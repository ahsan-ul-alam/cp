/**
 * Historical analytics for the Admin Control Center. All aggregation happens in PostgreSQL over
 * indexed timestamp ranges; nothing is computed by loading rows into Node.
 *
 * Population definitions (also shown in the UI):
 *  - Guest identity: an opaque browser identity issued by the realtime server. Pseudonymous — one
 *    person may hold several (devices, cleared storage) and several people may share one.
 *  - Active player: a guest identity with at least one PlayerSession (live multiplayer socket)
 *    overlapping the period.
 *  - Match participant: a human (non-bot) seat with a stored identity in an online match.
 *  - Offline browser: a random per-browser analytics id reporting bot/local matches. Not linked
 *    to guest identities. Local participants are counted per match, never identified.
 *  - Bots are never counted as players: online bot takeovers keep the human's seat record, and
 *    offline bot seats are reported separately (botPlayers).
 */
import type { Db } from "./client";
import { addDays, type DateRange } from "./time";
import { localTs, num, numOrNull, raw, sql, utc } from "./sql";

// ---- Shared building blocks -------------------------------------------------------------------

async function countActivePlayers(db: Db, from: Date, to: Date): Promise<number> {
  const [r] = await db.$queryRaw<{ n: bigint }[]>(sql`
    SELECT count(DISTINCT "guestId") AS n FROM "PlayerSession"
    WHERE "startedAt" < ${utc(to)} AND COALESCE("endedAt", "lastSeenAt") >= ${utc(from)}`);
  return num(r?.n);
}

async function countReturningPlayers(db: Db, from: Date, to: Date): Promise<number> {
  const [r] = await db.$queryRaw<{ n: bigint }[]>(sql`
    SELECT count(DISTINCT ps."guestId") AS n
    FROM "PlayerSession" ps JOIN "GuestIdentity" g ON g.id = ps."guestId"
    WHERE ps."startedAt" < ${utc(to)} AND COALESCE(ps."endedAt", ps."lastSeenAt") >= ${utc(from)}
      AND g."createdAt" < ${utc(from)}`);
  return num(r?.n);
}

export interface ModeCounts {
  started: number;
  completed: number;
  abandoned: number;
  inProgress: number;
  /** Mean duration of completed matches, seconds. */
  avgDurationSec: number | null;
  /** Mean rounds played in completed matches. */
  avgRounds: number | null;
}

/** Online matches, cohorted by start time (status as of now). */
async function onlineMatchCounts(db: Db, from: Date, to: Date): Promise<ModeCounts> {
  const [r] = await db.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT
      count(*) AS started,
      count(*) FILTER (WHERE m.status = 'COMPLETED') AS completed,
      count(*) FILTER (WHERE m.status = 'ABANDONED') AS abandoned,
      count(*) FILTER (WHERE m.status = 'IN_PROGRESS') AS in_progress,
      avg(EXTRACT(EPOCH FROM (m."completedAt" - m."startedAt"))) FILTER (WHERE m.status = 'COMPLETED') AS avg_dur,
      avg((SELECT count(*) FROM "GameRound" r WHERE r."matchId" = m.id)) FILTER (WHERE m.status = 'COMPLETED') AS avg_rounds
    FROM "GameMatch" m
    WHERE m."startedAt" >= ${utc(from)} AND m."startedAt" < ${utc(to)}`);
  return {
    started: num(r?.started),
    completed: num(r?.completed),
    abandoned: num(r?.abandoned),
    inProgress: num(r?.in_progress),
    avgDurationSec: round1(numOrNull(r?.avg_dur)),
    avgRounds: round1(numOrNull(r?.avg_rounds)),
  };
}

async function offlineMatchCounts(db: Db, mode: "BOTS" | "LOCAL", from: Date, to: Date): Promise<ModeCounts> {
  const [r] = await db.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT
      count(*) AS started,
      count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
      count(*) FILTER (WHERE status = 'ABANDONED') AS abandoned,
      count(*) FILTER (WHERE status = 'IN_PROGRESS') AS in_progress,
      avg("durationMs" / 1000.0) FILTER (WHERE status = 'COMPLETED') AS avg_dur,
      avg("roundsPlayed") FILTER (WHERE status = 'COMPLETED') AS avg_rounds
    FROM "OfflineMatch"
    WHERE mode = ${mode}::"OfflineMode" AND "startedAt" >= ${utc(from)} AND "startedAt" < ${utc(to)}`);
  return {
    started: num(r?.started),
    completed: num(r?.completed),
    abandoned: num(r?.abandoned),
    inProgress: num(r?.in_progress),
    avgDurationSec: round1(numOrNull(r?.avg_dur)),
    avgRounds: round1(numOrNull(r?.avg_rounds)),
  };
}

async function concurrency(db: Db, from: Date, to: Date): Promise<{ avg: number | null; peak: number | null; samples: number }> {
  const [r] = await db.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT avg(total) AS avg, max(total) AS peak, count(*) AS samples FROM (
      SELECT "at", sum("onlinePlayers") AS total FROM "PresenceSample"
      WHERE "at" >= ${utc(from)} AND "at" < ${utc(to)} GROUP BY "at"
    ) t`);
  return { avg: round1(numOrNull(r?.avg)), peak: numOrNull(r?.peak), samples: num(r?.samples) };
}

async function roundsPlayed(db: Db, from: Date, to: Date): Promise<{ online: number; offline: number }> {
  const [r] = await db.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT
      (SELECT count(*) FROM "GameRound" WHERE "endedAt" >= ${utc(from)} AND "endedAt" < ${utc(to)}) AS online,
      (SELECT COALESCE(sum("roundsPlayed"), 0) FROM "OfflineMatch" WHERE "startedAt" >= ${utc(from)} AND "startedAt" < ${utc(to)}) AS offline`);
  return { online: num(r?.online), offline: num(r?.offline) };
}

function round1(v: number | null): number | null {
  return v === null || Number.isNaN(v) ? null : Math.round(v * 10) / 10;
}

function sumModes(...m: ModeCounts[]) {
  return {
    started: m.reduce((a, x) => a + x.started, 0),
    completed: m.reduce((a, x) => a + x.completed, 0),
    abandoned: m.reduce((a, x) => a + x.abandoned, 0),
    inProgress: m.reduce((a, x) => a + x.inProgress, 0),
  };
}

// ---- Overview (all-time totals + "today") -----------------------------------------------------

export async function getOverviewHistorical(db: Db, today: DateRange) {
  const [
    guestIdentities,
    guestsWithProfile,
    playersWithMatches,
    totals,
    activeToday,
    newToday,
    returningToday,
    online,
    bots,
    local,
    conc,
    rounds,
  ] = await Promise.all([
    db.guestIdentity.count(),
    db.playerProfile.count(),
    db.playerStatistics.count({ where: { gamesPlayed: { gt: 0 } } }),
    db.$queryRaw<Record<string, unknown>[]>(sql`
      SELECT
        (SELECT count(*) FROM "GameMatch") AS online_matches,
        (SELECT count(*) FROM "GameMatch" WHERE status = 'COMPLETED') AS online_completed,
        (SELECT count(*) FROM "GameMatch" WHERE status = 'ABANDONED') AS online_abandoned,
        (SELECT count(*) FROM "OfflineMatch") AS offline_matches,
        (SELECT count(*) FROM "GameRound") AS online_rounds,
        (SELECT COALESCE(sum("roundsPlayed"), 0) FROM "OfflineMatch") AS offline_rounds,
        (SELECT count(DISTINCT "browserId") FROM "OfflineMatch") AS offline_browsers`),
    countActivePlayers(db, today.from, today.to),
    db.guestIdentity.count({ where: { createdAt: { gte: today.from, lt: today.to } } }),
    countReturningPlayers(db, today.from, today.to),
    onlineMatchCounts(db, today.from, today.to),
    offlineMatchCounts(db, "BOTS", today.from, today.to),
    offlineMatchCounts(db, "LOCAL", today.from, today.to),
    concurrency(db, today.from, today.to),
    roundsPlayed(db, today.from, today.to),
  ]);
  const t = totals[0] ?? {};
  return {
    totals: {
      guestIdentities,
      guestsWithProfile,
      playersWithMatches,
      /** Registration is not implemented; reported explicitly rather than as 0. */
      registeredUsers: null as number | null,
      onlineMatches: num(t.online_matches),
      onlineCompleted: num(t.online_completed),
      onlineAbandoned: num(t.online_abandoned),
      offlineMatches: num(t.offline_matches),
      onlineRounds: num(t.online_rounds),
      offlineRounds: num(t.offline_rounds),
      offlineBrowsers: num(t.offline_browsers),
    },
    today: {
      startDate: today.startDate,
      activePlayers: activeToday,
      newPlayers: newToday,
      returningPlayers: returningToday,
      matches: { online, bots, local, all: sumModes(online, bots, local) },
      avgConcurrentPlayers: conc.avg,
      peakConcurrentPlayers: conc.peak,
      concurrencySamples: conc.samples,
      roundsPlayed: rounds,
    },
  };
}

// ---- Full analytics report --------------------------------------------------------------------

export interface DailyRow {
  date: string;
  activePlayers: number;
  newPlayers: number;
  onlineStarted: number;
  onlineCompleted: number;
  onlineAbandoned: number;
  botMatches: number;
  localMatches: number;
  avgConcurrent: number | null;
  peakConcurrent: number | null;
}

async function dailySeries(db: Db, range: DateRange): Promise<DailyRow[]> {
  const tz = range.tz;
  const startDate = range.startDate;
  const endDate = range.endDate;
  // Column names are fixed literals below, never user input.
  const day = (col: "createdAt" | "startedAt" | "at") =>
    sql`to_char(date_trunc('day', ${localTs(raw(`"${col}"`), tz)}), 'YYYY-MM-DD')`;

  const [active, guests, online, offline, conc] = await Promise.all([
    db.$queryRaw<{ d: string; n: bigint }[]>(sql`
      WITH bounds AS (
        SELECT to_char(d, 'YYYY-MM-DD') AS d,
          ((d::timestamp) AT TIME ZONE ${tz}) AT TIME ZONE 'UTC' AS s,
          (((d + interval '1 day')::timestamp) AT TIME ZONE ${tz}) AT TIME ZONE 'UTC' AS e
        FROM generate_series(${startDate}::date, ${endDate}::date, interval '1 day') d
      )
      SELECT b.d, (
        SELECT count(DISTINCT ps."guestId") FROM "PlayerSession" ps
        WHERE ps."startedAt" < b.e AND COALESCE(ps."endedAt", ps."lastSeenAt") >= b.s
      ) AS n
      FROM bounds b`),
    db.$queryRaw<{ d: string; n: bigint }[]>(sql`
      SELECT ${day("createdAt")} AS d, count(*) AS n FROM "GuestIdentity"
      WHERE "createdAt" >= ${utc(range.from)} AND "createdAt" < ${utc(range.to)} GROUP BY 1`),
    db.$queryRaw<{ d: string; started: bigint; completed: bigint; abandoned: bigint }[]>(sql`
      SELECT ${day("startedAt")} AS d, count(*) AS started,
        count(*) FILTER (WHERE status = 'COMPLETED') AS completed,
        count(*) FILTER (WHERE status = 'ABANDONED') AS abandoned
      FROM "GameMatch" WHERE "startedAt" >= ${utc(range.from)} AND "startedAt" < ${utc(range.to)} GROUP BY 1`),
    db.$queryRaw<{ d: string; bots: bigint; local: bigint }[]>(sql`
      SELECT ${day("startedAt")} AS d,
        count(*) FILTER (WHERE mode = 'BOTS') AS bots,
        count(*) FILTER (WHERE mode = 'LOCAL') AS local
      FROM "OfflineMatch" WHERE "startedAt" >= ${utc(range.from)} AND "startedAt" < ${utc(range.to)} GROUP BY 1`),
    db.$queryRaw<{ d: string; avg: unknown; peak: unknown }[]>(sql`
      SELECT d, avg(total) AS avg, max(total) AS peak FROM (
        SELECT ${day("at")} AS d, "at", sum("onlinePlayers") AS total FROM "PresenceSample"
        WHERE "at" >= ${utc(range.from)} AND "at" < ${utc(range.to)} GROUP BY 1, 2
      ) t GROUP BY d`),
  ]);

  const by = <T extends { d: string }>(rows: T[]) => new Map(rows.map((r) => [r.d, r]));
  const a = by(active);
  const g = by(guests);
  const o = by(online);
  const f = by(offline);
  const c = by(conc);
  return range.days.map((date) => ({
    date,
    activePlayers: num(a.get(date)?.n),
    newPlayers: num(g.get(date)?.n),
    onlineStarted: num(o.get(date)?.started),
    onlineCompleted: num(o.get(date)?.completed),
    onlineAbandoned: num(o.get(date)?.abandoned),
    botMatches: num(f.get(date)?.bots),
    localMatches: num(f.get(date)?.local),
    avgConcurrent: round1(numOrNull(c.get(date)?.avg)),
    peakConcurrent: numOrNull(c.get(date)?.peak),
  }));
}

export interface RetentionResult {
  cohortSize: number;
  d1: { eligible: number; retained: number; rate: number | null };
  d7: { eligible: number; retained: number; rate: number | null };
  d30: { eligible: number; retained: number; rate: number | null };
}

/**
 * Cohort = guest identities first seen in the range. Day-N retention = share of the cohort with a
 * multiplayer session during the 24 h window starting N days after their first local day.
 * Members whose day-N window hasn't finished yet are excluded from that day's denominator.
 */
export async function retention(db: Db, range: DateRange, now = new Date()): Promise<RetentionResult> {
  const tz = range.tz;
  const window = (n: number) => sql`EXISTS (
      SELECT 1 FROM "PlayerSession" ps WHERE ps."guestId" = c.id
        AND ps."startedAt" < c.day0 + ${`${n + 1} days`}::interval
        AND COALESCE(ps."endedAt", ps."lastSeenAt") >= c.day0 + ${`${n} days`}::interval)`;
  const eligible = (n: number) => sql`c.day0 + ${`${n + 1} days`}::interval <= ${utc(now)}`;
  const [r] = await db.$queryRaw<Record<string, unknown>[]>(sql`
    WITH c AS (
      SELECT id,
        (date_trunc('day', ${localTs(sql`"createdAt"`, tz)}) AT TIME ZONE ${tz}) AT TIME ZONE 'UTC' AS day0
      FROM "GuestIdentity"
      WHERE "createdAt" >= ${utc(range.from)} AND "createdAt" < ${utc(range.to)}
    )
    SELECT count(*) AS size,
      count(*) FILTER (WHERE ${eligible(1)}) AS e1,
      count(*) FILTER (WHERE ${eligible(1)} AND ${window(1)}) AS r1,
      count(*) FILTER (WHERE ${eligible(7)}) AS e7,
      count(*) FILTER (WHERE ${eligible(7)} AND ${window(7)}) AS r7,
      count(*) FILTER (WHERE ${eligible(30)}) AS e30,
      count(*) FILTER (WHERE ${eligible(30)} AND ${window(30)}) AS r30
    FROM c`);
  const cell = (e: unknown, rr: unknown) => {
    const eligibleN = num(e);
    const retained = num(rr);
    return { eligible: eligibleN, retained, rate: eligibleN > 0 ? Math.round((retained / eligibleN) * 1000) / 1000 : null };
  };
  return {
    cohortSize: num(r?.size),
    d1: cell(r?.e1, r?.r1),
    d7: cell(r?.e7, r?.r7),
    d30: cell(r?.e30, r?.r30),
  };
}

export async function getAnalyticsReport(db: Db, range: DateRange, now = new Date()) {
  const end = range.to;
  const rolling = (days: number) => {
    // Rolling windows end at the range end (or now, whichever is earlier).
    const stop = end.getTime() > now.getTime() ? now : end;
    return { from: new Date(stop.getTime() - days * 86_400_000), to: stop };
  };
  const d1 = rolling(1);
  const d7 = rolling(7);
  const d30 = rolling(30);

  const [
    dau,
    wau,
    mau,
    active,
    newPlayers,
    returning,
    online,
    bots,
    local,
    perPlayer,
    offlineUsage,
    conc,
    rounds,
    daily,
    ret,
  ] = await Promise.all([
    countActivePlayers(db, d1.from, d1.to),
    countActivePlayers(db, d7.from, d7.to),
    countActivePlayers(db, d30.from, d30.to),
    countActivePlayers(db, range.from, range.to),
    db.guestIdentity.count({ where: { createdAt: { gte: range.from, lt: range.to } } }),
    countReturningPlayers(db, range.from, range.to),
    onlineMatchCounts(db, range.from, range.to),
    offlineMatchCounts(db, "BOTS", range.from, range.to),
    offlineMatchCounts(db, "LOCAL", range.from, range.to),
    db.$queryRaw<Record<string, unknown>[]>(sql`
      SELECT count(*) AS seats, count(DISTINCT mp."profileId") AS players
      FROM "MatchParticipant" mp JOIN "GameMatch" m ON m.id = mp."matchId"
      WHERE NOT mp."isBot" AND mp."profileId" IS NOT NULL
        AND m."startedAt" >= ${utc(range.from)} AND m."startedAt" < ${utc(range.to)}`),
    db.$queryRaw<Record<string, unknown>[]>(sql`
      SELECT
        count(DISTINCT "browserId") FILTER (WHERE mode = 'BOTS') AS bot_browsers,
        count(DISTINCT "browserId") FILTER (WHERE mode = 'LOCAL') AS local_browsers,
        COALESCE(sum("humanPlayers") FILTER (WHERE mode = 'LOCAL'), 0) AS local_participants,
        COALESCE(sum("botPlayers"), 0) AS bot_seats,
        count(*) FILTER (WHERE mode = 'BOTS' AND "botDifficulty" = 'easy') AS easy,
        count(*) FILTER (WHERE mode = 'BOTS' AND "botDifficulty" = 'medium') AS medium,
        count(*) FILTER (WHERE mode = 'BOTS' AND "botDifficulty" = 'hard') AS hard
      FROM "OfflineMatch" WHERE "startedAt" >= ${utc(range.from)} AND "startedAt" < ${utc(range.to)}`),
    concurrency(db, range.from, range.to),
    roundsPlayed(db, range.from, range.to),
    dailySeries(db, range),
    retention(db, range, now),
  ]);

  const pp = perPlayer[0] ?? {};
  const ou = offlineUsage[0] ?? {};
  const seats = num(pp.seats);
  const participants = num(pp.players);
  const totalMatches = online.started + bots.started + local.started;
  const share = (n: number) => (totalMatches > 0 ? Math.round((n / totalMatches) * 1000) / 1000 : null);

  return {
    range: {
      preset: range.preset,
      tz: range.tz,
      startDate: range.startDate,
      endDate: range.endDate,
      from: range.from.toISOString(),
      to: range.to.toISOString(),
    },
    players: {
      dau,
      wau,
      mau,
      activeInRange: active,
      newInRange: newPlayers,
      returningInRange: returning,
      matchParticipants: participants,
      offlineBotBrowsers: num(ou.bot_browsers),
      offlineLocalBrowsers: num(ou.local_browsers),
    },
    matches: { online, bots, local, all: sumModes(online, bots, local) },
    matchesPerPlayer: participants > 0 ? Math.round((seats / participants) * 100) / 100 : null,
    modePopularity: [
      { mode: "online", matches: online.started, share: share(online.started) },
      { mode: "bots", matches: bots.started, share: share(bots.started) },
      { mode: "local", matches: local.started, share: share(local.started) },
    ].sort((a, b) => b.matches - a.matches),
    botUsage: {
      matches: bots.started,
      browsers: num(ou.bot_browsers),
      botSeats: num(ou.bot_seats),
      byDifficulty: { easy: num(ou.easy), medium: num(ou.medium), hard: num(ou.hard) },
    },
    localUsage: {
      matches: local.started,
      browsers: num(ou.local_browsers),
      /** Sum of pass-and-play seats; the same people may be counted in several matches. */
      participantSeats: num(ou.local_participants),
    },
    onlineUsage: { matches: online.started, uniquePlayers: participants, humanSeats: seats },
    concurrency: conc,
    roundsPlayed: rounds,
    daily,
    retention: ret,
  };
}

export type AnalyticsReport = Awaited<ReturnType<typeof getAnalyticsReport>>;

// ---- Leaderboard analytics --------------------------------------------------------------------

export async function getLeaderboardAnalytics(db: Db, sort: "points" | "wins" | "winRate" | "best", limit = 25) {
  const take = Math.min(Math.max(limit, 1), 100);
  const minGames = sort === "winRate" ? 3 : 1;
  const rows = await db.$queryRaw<Record<string, unknown>[]>(sql`
    SELECT g.id AS guest_id, p.nickname, p.avatar, p."showOnLeaderboard" AS public, g.status,
      s."gamesPlayed", s."gamesWon", s."roundsPlayed", s."totalPoints", s."highestMatchScore",
      s."correctGuesses", s."incorrectGuesses",
      CASE WHEN s."gamesPlayed" > 0 THEN s."gamesWon"::float / s."gamesPlayed" ELSE 0 END AS win_rate
    FROM "PlayerStatistics" s
    JOIN "PlayerProfile" p ON p.id = s."profileId"
    JOIN "GuestIdentity" g ON g.id = p."guestId"
    WHERE s."gamesPlayed" >= ${minGames}
    ORDER BY ${
      sort === "wins"
        ? sql`s."gamesWon" DESC, s."totalPoints" DESC`
        : sort === "winRate"
          ? sql`win_rate DESC, s."gamesPlayed" DESC`
          : sort === "best"
            ? sql`s."highestMatchScore" DESC, s."gamesWon" DESC`
            : sql`s."totalPoints" DESC, s."gamesWon" DESC`
    }
    LIMIT ${take}`);
  return rows.map((r, i) => ({
    rank: i + 1,
    guestId: String(r.guest_id),
    nickname: String(r.nickname),
    avatar: String(r.avatar),
    public: Boolean(r.public),
    status: String(r.status),
    gamesPlayed: num(r.gamesPlayed),
    gamesWon: num(r.gamesWon),
    winRate: Math.round(num(r.win_rate) * 1000) / 1000,
    roundsPlayed: num(r.roundsPlayed),
    totalPoints: num(r.totalPoints),
    highestMatchScore: num(r.highestMatchScore),
    guessAccuracy:
      num(r.correctGuesses) + num(r.incorrectGuesses) > 0
        ? Math.round((num(r.correctGuesses) / (num(r.correctGuesses) + num(r.incorrectGuesses))) * 1000) / 1000
        : null,
  }));
}

// ---- Recent finished matches (for the overview feed) -------------------------------------------

export async function getRecentMatches(db: Db, limit = 10) {
  const rows = await db.gameMatch.findMany({
    where: { status: { not: "IN_PROGRESS" } },
    orderBy: { completedAt: "desc" },
    take: Math.min(limit, 50),
    select: {
      id: true,
      status: true,
      totalRounds: true,
      startedAt: true,
      completedAt: true,
      endReason: true,
      room: { select: { code: true } },
      _count: { select: { rounds: true } },
      participants: { select: { displayName: true, isWinner: true, isBot: true, finalScore: true }, orderBy: { seat: "asc" } },
    },
  });
  return rows.map((m) => ({
    id: m.id,
    roomCode: m.room.code,
    status: m.status,
    endReason: m.endReason,
    totalRounds: m.totalRounds,
    roundsPlayed: m._count.rounds,
    startedAt: m.startedAt.toISOString(),
    endedAt: m.completedAt?.toISOString() ?? null,
    winners: m.status === "COMPLETED" ? m.participants.filter((p) => p.isWinner).map((p) => p.displayName) : [],
  }));
}

export { addDays };
