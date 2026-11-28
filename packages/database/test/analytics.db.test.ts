/**
 * Data-accuracy tests against a real PostgreSQL (TEST_DATABASE_URL). The fixture lives in a random
 * past week so the expected numbers are exact regardless of other data; rows created here are
 * removed afterwards (audit rows are append-only by design and stay).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrismaClient } from "../src/client";
import {
  getAnalyticsReport,
  getLeaderboardAnalytics,
  retention,
} from "../src/analytics";
import {
  effectiveGuestStatus,
  findGuestAuth,
  runMaintenance,
  writePresenceSample,
  DEFAULT_RETENTION,
} from "../src/activity";
import {
  checkSession,
  createAdminAccount,
  createAdminSession,
  findSessionByToken,
  isLocked,
  recordLoginFailure,
  revokeSession,
  setAdminPassword,
  writeAudit,
  ADMIN_SESSION_IDLE_MS,
} from "../src/admin-auth";
import { listModerationForGuest, revokeGuestToken, setGuestStatus } from "../src/moderation";
import { getPlayerDetail, listPlayers } from "../src/players";
import {
  markMatchAbandoned,
  recordMatchCompletion,
  recordMatchStart,
  recordRound,
  type RoleName,
} from "../src/repository";
import { ingestTelemetry } from "../src/telemetry";
import { addDays, resolveDateRange, startOfLocalDay } from "../src/time";

const DB_URL = process.env.TEST_DATABASE_URL;
const TZ = "Asia/Dhaka";

describe.skipIf(!DB_URL)("analytics accuracy (PostgreSQL)", () => {
  const db = createPrismaClient(DB_URL!);
  const tag = randomBytes(4).toString("hex");
  const year = 2001 + Math.floor(Math.random() * 19);
  const D = (n: number) => addDays(`${year}-03-01`, n - 1); // D(1) … D(7)
  const at = (day: number, hour: number, minute = 0) =>
    new Date(startOfLocalDay(D(day), TZ).getTime() + (hour * 60 + minute) * 60_000);
  const range = resolveDateRange({ preset: "custom", start: D(1), end: D(7) }, TZ);
  const later = new Date(range.to.getTime() + 60 * 86_400_000);

  const gid = (n: string) => `g_${tag}${n}`.padEnd(20, "x");
  const g = { old: gid("old"), a: gid("aaa"), b: gid("bbb"), c: gid("ccc") };
  const roomIds: string[] = [];
  const matchKeys: string[] = [];
  const instances = [`i1-${tag}`, `i2-${tag}`];
  const adminEmails: string[] = [];
  const browser = `br_${tag}_aaaaaaaaaa`;
  const otherBrowser = `br_${tag}_bbbbbbbbbb`;
  const ev = (n: string) => `ev_${tag}_${n}`.padEnd(20, "0");
  const mk = (n: string) => {
    const k = `mk_${tag}_${n}`.padEnd(20, "0");
    matchKeys.push(k);
    return k;
  };

  const session = (guestId: string, start: Date, end: Date, instanceId = instances[0]!) =>
    db.playerSession.create({ data: { id: randomUUID(), guestId, instanceId, startedAt: start, lastSeenAt: end, endedAt: end } });

  async function onlineMatch(opts: { day: number; humans: string[]; finish: "complete" | "abandon" | "admin"; rounds?: number }) {
    const roomId = randomUUID();
    roomIds.push(roomId);
    const matchId = randomUUID();
    const keys = [...opts.humans];
    while (keys.length < 4) keys.push(`bot-${keys.length}-${tag}`);
    const startedAt = at(opts.day, 12);
    await recordMatchStart(db, {
      matchId,
      roomId,
      roomCreatedAt: new Date(startedAt.getTime() - 60_000),
      roomCode: "TST" + tag.slice(0, 3).toUpperCase().replace(/[^A-Z2-9]/g, "Z"),
      isPublic: false,
      startedAt,
      settings: { totalRounds: 2, guessTimerSec: 0, animationSpeed: "fast", skipCinematics: true, roleLanguage: "both", isPublic: false, rules: {} },
      participants: keys.map((k, seat) => ({ seat, playerKey: k, name: `P${seat}-${tag}`, avatar: "tiger", isBot: k.startsWith("bot-") })),
    });
    const roles: RoleName[] = ["police", "chor", "babu", "dakat"];
    const totals: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
    for (let r = 1; r <= (opts.rounds ?? 0); r++) {
      const assignments = Object.fromEntries(keys.map((k, i) => [k, roles[(i + r) % 4]!])) as Record<string, RoleName>;
      const police = keys.find((k) => assignments[k] === "police")!;
      const chor = keys.find((k) => assignments[k] === "chor")!;
      const points = Object.fromEntries(keys.map((k) => [k, assignments[k] === "chor" ? 0 : 500]));
      for (const k of keys) totals[k]! += points[k]!;
      await recordRound(db, {
        matchId,
        number: r,
        outcome: "correct",
        startedAt: new Date(startedAt.getTime() + (r - 1) * 120_000),
        endedAt: new Date(startedAt.getTime() + r * 120_000),
        assignments,
        policeKey: police,
        targetKey: chor,
        correct: true,
        timedOut: false,
        points,
        totalsAfter: { ...totals },
      });
    }
    if (opts.finish === "complete") {
      await recordMatchCompletion(db, {
        matchId,
        completedAt: new Date(startedAt.getTime() + 600_000),
        standings: keys.map((k, i) => ({ playerKey: k, total: totals[k]!, rank: i + 1, isWinner: i === 0 })),
        stats: keys.map((k) => ({
          playerKey: k,
          roundsPlayed: opts.rounds ?? 0,
          roleCounts: { babu: 1, police: 1, dakat: 0, chor: 0 },
          correctGuesses: 1,
          incorrectGuesses: 0,
          total: totals[k]!,
        })),
      });
    }
    if (opts.finish === "abandon") await markMatchAbandoned(db, matchId, "abandoned");
    if (opts.finish === "admin") await markMatchAbandoned(db, matchId, "admin");
    return matchId;
  }

  let abandonedId = "";
  let adminClosedId = "";

  beforeAll(async () => {
    // Identities: one older than the range (returning), three new (one never connects).
    await db.guestIdentity.createMany({
      data: [
        { id: g.old, tokenHash: "0".repeat(64), createdAt: new Date(at(1, 0).getTime() - 10 * 86_400_000) },
        { id: g.a, tokenHash: "0".repeat(64), createdAt: at(1, 9) },
        { id: g.b, tokenHash: "0".repeat(64), createdAt: at(3, 23, 30) },
        { id: g.c, tokenHash: "0".repeat(64), createdAt: at(5, 8) },
      ],
    });
    await session(g.old, at(2, 10), at(2, 10, 30));
    // Two overlapping sessions (two tabs on two instances) — must count once.
    await session(g.a, at(1, 9), at(1, 9, 20), instances[0]);
    await session(g.a, at(1, 9, 5), at(1, 9, 25), instances[1]);
    await session(g.a, at(2, 18), at(2, 18, 40));
    // Crosses local midnight D3 → D4.
    await session(g.b, at(3, 23, 30), at(4, 0, 10));

    await onlineMatch({ day: 2, humans: [g.a, g.old, g.b], finish: "complete", rounds: 2 });
    abandonedId = await onlineMatch({ day: 3, humans: [g.a], finish: "abandon", rounds: 1 });
    // Closed by an admin. (No IN_PROGRESS rows are left in the shared test DB: the realtime
    // server's stale-match sweep, exercised by its own tests, would legitimately flip them.)
    adminClosedId = await onlineMatch({ day: 4, humans: [g.a], finish: "admin" });

    await writePresenceSample(db, { instanceId: instances[0]!, at: at(2, 12), onlinePlayers: 2, sockets: 3, activeRooms: 1, playersInMatches: 2 });
    await writePresenceSample(db, { instanceId: instances[1]!, at: at(2, 12), onlinePlayers: 3, sockets: 3, activeRooms: 1, playersInMatches: 0 });
    await writePresenceSample(db, { instanceId: instances[0]!, at: at(2, 12, 1), onlinePlayers: 1, sockets: 1, activeRooms: 0, playersInMatches: 0 });
  });

  afterAll(async () => {
    await db.gameRoom.deleteMany({ where: { id: { in: roomIds } } });
    await db.guestIdentity.deleteMany({ where: { id: { in: Object.values(g) } } });
    await db.offlineMatch.deleteMany({ where: { id: { in: matchKeys } } });
    await db.analyticsEvent.deleteMany({ where: { matchKey: { in: matchKeys } } });
    await db.presenceSample.deleteMany({ where: { instanceId: { in: instances } } });
    await db.adminAccount.deleteMany({ where: { email: { in: adminEmails } } });
    await db.$disconnect();
  });

  it("ingests local/bot telemetry idempotently, rejects role data, and ignores foreign browsers", async () => {
    const now = at(6, 12).getTime();
    const k1 = mk("bots1");
    const k2 = mk("local2");
    const k3 = mk("local3");
    const k4 = mk("local4");
    const bot = { mode: "bots", totalRounds: 5, humanPlayers: 1, botPlayers: 3, botDifficulty: "hard" } as const;
    const local = { mode: "local", totalRounds: 5, humanPlayers: 4, botPlayers: 0 } as const;
    const batch1 = [
      { ...bot, id: ev("1"), type: "match_started", matchKey: k1, occurredAt: at(2, 14).getTime() },
      { ...bot, id: ev("2"), type: "match_completed", matchKey: k1, occurredAt: at(2, 14, 5).getTime(), roundsPlayed: 5, durationMs: 300_000 },
      { ...local, id: ev("3"), type: "match_started", matchKey: k2, occurredAt: at(3, 9).getTime() },
      { ...local, id: ev("4"), type: "match_abandoned", matchKey: k2, occurredAt: at(3, 9, 4).getTime(), roundsPlayed: 2, durationMs: 240_000 },
      // Start lost: only the completion arrives.
      { ...local, id: ev("5"), type: "match_completed", matchKey: k3, occurredAt: at(6, 10).getTime(), roundsPlayed: 3, durationMs: 180_000 },
      { ...local, id: ev("6"), type: "match_started", matchKey: k4, occurredAt: at(6, 11).getTime() },
      // Carries hidden role data → rejected.
      { ...bot, id: ev("7"), type: "match_started", matchKey: mk("evil"), occurredAt: at(2, 9).getTime(), roles: { me: "police" } },
    ];
    const r1 = await ingestTelemetry(db, browser, batch1, now);
    expect(r1).toMatchObject({ accepted: 6, duplicates: 0, rejected: 1 });
    expect(r1.settledIds).toContain(ev("7"));

    // An offline buffer resent after a network failure is not double counted.
    const r2 = await ingestTelemetry(db, browser, batch1, now);
    expect(r2).toMatchObject({ accepted: 0, duplicates: 6, rejected: 1 });

    // Another browser cannot finish someone else's match.
    await ingestTelemetry(db, otherBrowser, [{ ...local, id: ev("8"), type: "match_completed", matchKey: k4, occurredAt: at(6, 11, 30).getTime(), roundsPlayed: 5, durationMs: 1000 }], now);
    expect((await db.offlineMatch.findUnique({ where: { id: k4 } }))?.status).toBe("IN_PROGRESS");

    const k3row = await db.offlineMatch.findUnique({ where: { id: k3 } });
    expect(k3row?.status).toBe("COMPLETED");
    expect(k3row?.startedAt.toISOString()).toBe(new Date(at(6, 10).getTime() - 180_000).toISOString());
    // Stored payload is whitelisted fields only.
    const stored = await db.analyticsEvent.findUnique({ where: { id: ev("2") } });
    expect(Object.keys(stored!.payload as object).sort()).toEqual(["botDifficulty", "botPlayers", "durationMs", "humanPlayers", "roundsPlayed", "totalRounds"]);

    // Too old relative to the server clock → rejected.
    const stale = await ingestTelemetry(db, browser, [{ ...bot, id: ev("9"), type: "match_started", matchKey: mk("old"), occurredAt: now - 20 * 86_400_000 }], now);
    expect(stale.rejected).toBe(1);
  });

  it("counts unique players, new vs returning, matches by mode and outcome", async () => {
    const r = await getAnalyticsReport(db, range, later);
    expect(r.players.activeInRange).toBe(3); // old, a, b — a's two tabs count once; c never connected
    expect(r.players.newInRange).toBe(3); // a, b, c
    expect(r.players.returningInRange).toBe(1); // old
    expect(r.players.matchParticipants).toBe(3); // humans only, bots excluded
    expect(r.matchesPerPlayer).toBeCloseTo(5 / 3, 2);

    expect(r.matches.online).toMatchObject({ started: 3, completed: 1, abandoned: 2, inProgress: 0, avgDurationSec: 600, avgRounds: 2 });
    expect(r.matches.bots).toMatchObject({ started: 1, completed: 1, abandoned: 0, avgDurationSec: 300, avgRounds: 5 });
    expect(r.matches.local).toMatchObject({ started: 3, completed: 1, abandoned: 1, inProgress: 1 });
    expect(r.matches.all).toMatchObject({ started: 7, completed: 3, abandoned: 3, inProgress: 1 });

    expect(r.botUsage).toMatchObject({ matches: 1, browsers: 1, botSeats: 3, byDifficulty: { easy: 0, medium: 0, hard: 1 } });
    expect(r.localUsage).toMatchObject({ matches: 3, browsers: 1, participantSeats: 12 });
    expect(r.modePopularity[0]!.matches).toBe(3);
    expect(r.modePopularity.find((m) => m.mode === "bots")!.share).toBeCloseTo(1 / 7, 3);

    expect(r.roundsPlayed).toEqual({ online: 3, offline: 10 });
    expect(r.concurrency).toMatchObject({ avg: 3, peak: 5, samples: 2 });
  });

  it("buckets daily series by the dashboard time zone", async () => {
    const r = await getAnalyticsReport(db, range, later);
    const day = (n: number) => r.daily.find((d) => d.date === D(n))!;
    expect(r.daily).toHaveLength(7);
    expect(day(1)).toMatchObject({ activePlayers: 1, newPlayers: 1 });
    expect(day(2)).toMatchObject({ activePlayers: 2, onlineStarted: 1, onlineCompleted: 1, botMatches: 1, peakConcurrent: 5 });
    // g.b signed up at 23:30 local on D3 (17:30 UTC) and played past midnight.
    expect(day(3)).toMatchObject({ activePlayers: 1, newPlayers: 1, onlineAbandoned: 1, localMatches: 1 });
    expect(day(4)).toMatchObject({ activePlayers: 1, onlineStarted: 1 });
    expect(day(5)).toMatchObject({ activePlayers: 0, newPlayers: 1 });
    expect(day(6)).toMatchObject({ localMatches: 2 });
  });

  it("computes cohort retention", async () => {
    const ret = await retention(db, range, later);
    expect(ret.cohortSize).toBe(3);
    expect(ret.d1).toEqual({ eligible: 3, retained: 2, rate: 0.667 }); // a (D2) and b (just after midnight)
    expect(ret.d7.retained).toBe(0);
    // Windows that have not finished yet are excluded.
    const early = await retention(db, range, at(4, 12));
    expect(early.d7.eligible).toBe(0);
    expect(early.d7.rate).toBeNull();
  });

  it("records abandoned matches with a reason", async () => {
    expect(await db.gameMatch.findUnique({ where: { id: abandonedId } })).toMatchObject({ status: "ABANDONED", endReason: "abandoned" });
    expect(await db.gameMatch.findUnique({ where: { id: adminClosedId } })).toMatchObject({ status: "ABANDONED", endReason: "admin" });
    // Abandoning is idempotent and never overwrites a completed match.
    await markMatchAbandoned(db, adminClosedId, "shutdown");
    expect((await db.gameMatch.findUnique({ where: { id: adminClosedId } }))?.endReason).toBe("admin");
  });

  it("lists players without secrets and with accurate per-player stats", async () => {
    const list = await listPlayers(db, { page: 1, pageSize: 10, search: g.a.slice(0, 14) });
    expect(list.rows.map((r) => r.guestId)).toContain(g.a);
    const row = list.rows.find((r) => r.guestId === g.a)!;
    expect(row).toMatchObject({ gamesPlayed: 1, sessions: 3 });
    const detail = await getPlayerDetail(db, g.a);
    expect(JSON.stringify(detail)).not.toContain("tokenHash");
    expect(JSON.stringify(detail)).not.toContain("0".repeat(64));
    expect(detail!.matches).toHaveLength(3);
    expect(detail!.participation).toMatchObject({ onlineMatches: 3, rooms: 3 });
    // Final scores are only shown for completed matches.
    expect(detail!.matches.filter((m) => m.finalScore !== null)).toHaveLength(1);
    const lb = await getLeaderboardAnalytics(db, "points", 100);
    expect(lb.some((p) => p.guestId === g.a)).toBe(true);
  });

  it("suspends, restores and revokes a guest identity with a history", async () => {
    const until = new Date(Date.now() + 3_600_000);
    await setGuestStatus(db, { guestId: g.c, status: "SUSPENDED", reason: "spam in names", adminId: null, until });
    const auth = await findGuestAuth(db, g.c);
    expect(auth?.status).toBe("SUSPENDED");
    expect(effectiveGuestStatus(auth!)).toBe("SUSPENDED");
    expect(effectiveGuestStatus(auth!, until.getTime() + 1)).toBe("ACTIVE");
    await expect(setGuestStatus(db, { guestId: g.c, status: "SUSPENDED", reason: "  ", adminId: null })).rejects.toThrow(/reason/);
    const tick = () => new Promise((r) => setTimeout(r, 15)); // distinct createdAt (ms precision)
    await tick();
    await setGuestStatus(db, { guestId: g.c, status: "ACTIVE", reason: "appeal accepted", adminId: null });
    const before = (await findGuestAuth(db, g.c))!.tokenHash;
    await tick();
    await revokeGuestToken(db, { guestId: g.c, reason: "token leak", adminId: null });
    expect((await findGuestAuth(db, g.c))!.tokenHash).not.toBe(before);
    const history = await listModerationForGuest(db, g.c);
    expect(history.map((h) => h.action)).toEqual(["REVOKE_SESSIONS", "RESTORE", "SUSPEND"]);
  });

  it("enforces admin session expiry, revocation, account status and lockout", async () => {
    const email = `admin-${tag}@example.test`;
    adminEmails.push(email);
    const account = await createAdminAccount(db, { email, displayName: "Test", password: "Sup3r-Secret-Pass", role: "ANALYST" });
    expect(account.passwordHash).not.toContain("Sup3r");
    await expect(createAdminAccount(db, { email, displayName: "Dup", password: "Sup3r-Secret-Pass", role: "ANALYST" })).rejects.toThrow(/exists/);
    await expect(createAdminAccount(db, { email: `weak-${tag}@example.test`, displayName: "W", password: "weak", role: "ANALYST" })).rejects.toThrow(/12/);

    const { token, session } = await createAdminSession(db, account, { userAgent: "vitest", ip: "203.0.113.0" });
    const found = await findSessionByToken(db, token);
    expect(found?.id).toBe(session.id);
    expect(found?.tokenHash).not.toBe(token);
    expect(checkSession(found).ok).toBe(true);
    expect(checkSession(found, session.lastSeenAt.getTime() + ADMIN_SESSION_IDLE_MS + 1)).toEqual({ ok: false, reason: "idle" });
    expect(checkSession(found, session.expiresAt.getTime() + 1)).toMatchObject({ ok: false });
    expect(await findSessionByToken(db, "wrong-token")).toBeNull();

    await revokeSession(db, session.id);
    expect(checkSession(await findSessionByToken(db, token))).toEqual({ ok: false, reason: "revoked" });

    const s2 = await createAdminSession(db, account, {});
    await db.adminAccount.update({ where: { id: account.id }, data: { status: "DISABLED" } });
    expect(checkSession(await findSessionByToken(db, s2.token))).toEqual({ ok: false, reason: "disabled" });
    await db.adminAccount.update({ where: { id: account.id }, data: { status: "ACTIVE" } });

    const s3 = await createAdminSession(db, account, {});
    await setAdminPassword(db, account.id, "An0ther-Secret-Pass");
    expect(checkSession(await findSessionByToken(db, s3.token)).ok).toBe(false);

    let acc = await db.adminAccount.findUniqueOrThrow({ where: { id: account.id } });
    for (let i = 0; i < 5; i++) {
      await recordLoginFailure(db, acc);
      acc = await db.adminAccount.findUniqueOrThrow({ where: { id: account.id } });
    }
    expect(isLocked(acc)).toBe(true);
  });

  it("keeps the audit log append-only and scrubs secrets", async () => {
    await writeAudit(db, {
      adminId: null,
      actorEmail: `cli-${tag}`,
      action: "test.audit",
      targetType: "test",
      targetId: tag,
      outcome: "success",
      details: { reason: "ok", password: "hunter2", token: "abc", room: "ABCDEF" },
    });
    const row = await db.adminAuditLog.findFirstOrThrow({ where: { targetId: tag, action: "test.audit" } });
    expect(row.details).toEqual({ reason: "ok", room: "ABCDEF" });
    await expect(db.adminAuditLog.update({ where: { id: row.id }, data: { outcome: "denied" } })).rejects.toThrow();
    await expect(db.adminAuditLog.delete({ where: { id: row.id } })).rejects.toThrow();
  });

  it("maintenance closes sessions orphaned by a crash and keeps history when retention is 0", async () => {
    const openId = randomUUID();
    await db.playerSession.create({ data: { id: openId, guestId: g.b, instanceId: instances[0]!, startedAt: at(5, 10), lastSeenAt: at(5, 10, 15) } });
    // 0 = keep forever: this test must not delete anything.
    const keepAll = { ...DEFAULT_RETENTION, analyticsEventDays: 0, playerSessionDays: 0, presenceSampleDays: 0, systemErrorDays: 0, adminSessionDays: 0 };
    const res = await runMaintenance(db, keepAll);
    expect(res.staleSessionsClosed).toBeGreaterThanOrEqual(1);
    expect(res).toMatchObject({ analyticsEvents: 0, playerSessions: 0, presenceSamples: 0, systemErrors: 0, adminSessions: 0 });
    // Closed at its last heartbeat, not "now" (keeps session durations honest).
    expect((await db.playerSession.findUnique({ where: { id: openId } }))?.endedAt?.toISOString()).toBe(at(5, 10, 15).toISOString());
    expect(await db.analyticsEvent.count({ where: { matchKey: { in: matchKeys } } })).toBeGreaterThan(0);
  });

  it("maintenance deletes only detailed rows older than the retention window", async () => {
    // Fixture rows are years old: a 1-day window removes this run's presence samples and events
    // (scoped by instance/matchKey checks below) but never matches or offline match summaries.
    const res = await runMaintenance(db, { ...DEFAULT_RETENTION, analyticsEventDays: 1, presenceSampleDays: 1, playerSessionDays: 0, systemErrorDays: 0, adminSessionDays: 0 });
    expect(res.presenceSamples).toBeGreaterThanOrEqual(3);
    expect(await db.presenceSample.count({ where: { instanceId: { in: instances } } })).toBe(0);
    expect(await db.playerSession.count({ where: { guestId: g.a } })).toBe(3);
    expect(await db.offlineMatch.count({ where: { id: { in: matchKeys } } })).toBeGreaterThan(0);
    expect(await db.gameMatch.count({ where: { id: { in: [abandonedId, adminClosedId] } } })).toBe(2);
  });
});
