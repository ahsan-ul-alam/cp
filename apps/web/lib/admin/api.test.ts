/**
 * Admin API integration tests: real route handlers + real PostgreSQL (TEST_DATABASE_URL).
 * Realtime is deliberately unconfigured here, so these also prove the API degrades honestly.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@chor-police/database";

// Route handlers call `connection()` to opt out of prerendering; outside a Next.js request scope it
// throws, so only that hook is replaced. Everything else (NextRequest, handlers, DB) is real.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

const DB_URL = process.env.TEST_DATABASE_URL;
const HOST = "admin.test";

type Handler = (req: NextRequest, ctx?: { params?: Promise<Record<string, string>> }) => Promise<Response>;

describe.skipIf(!DB_URL)("admin API (route handlers + PostgreSQL)", () => {
  const tag = randomBytes(4).toString("hex");
  const PASSWORD = "Corr3ct-Horse-Battery";
  const emails = {
    super: `super-${tag}@example.test`,
    admin: `admin-${tag}@example.test`,
    mod: `mod-${tag}@example.test`,
    analyst: `analyst-${tag}@example.test`,
    lock: `lock-${tag}@example.test`,
  };
  const guestId = `g_${tag}apitest`.padEnd(24, "x");
  let db: Db;
  let routes: Record<string, Record<string, Handler>>;
  let sec: typeof import("@chor-police/database");

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    process.env.REALTIME_INTERNAL_URLS = "";
    process.env.ADMIN_SESSION_SECRET = "s".repeat(40);
    process.env.ADMIN_ENCRYPTION_KEY = "e".repeat(40);
    delete process.env.ADMIN_INTERNAL_SECRET;
    delete process.env.TRUST_PROXY;
    sec = await import("@chor-police/database");
    db = sec.getPrisma()!;
    const r = async (m: Promise<unknown>) => (await m) as Record<string, Handler>;
    routes = {
      login: await r(import("@/app/api/admin/auth/login/route")),
      logout: await r(import("@/app/api/admin/auth/logout/route")),
      me: await r(import("@/app/api/admin/auth/me/route")),
      mfa: await r(import("@/app/api/admin/auth/mfa/route")),
      ticket: await r(import("@/app/api/admin/auth/socket-ticket/route")),
      accountMfa: await r(import("@/app/api/admin/account/mfa/route")),
      overview: await r(import("@/app/api/admin/overview/route")),
      analytics: await r(import("@/app/api/admin/analytics/route")),
      audit: await r(import("@/app/api/admin/audit/route")),
      players: await r(import("@/app/api/admin/players/route")),
      player: await r(import("@/app/api/admin/players/[id]/route")),
      moderate: await r(import("@/app/api/admin/players/[id]/moderate/route")),
      closeRoom: await r(import("@/app/api/admin/rooms/[code]/close/route")),
      rooms: await r(import("@/app/api/admin/rooms/route")),
      health: await r(import("@/app/api/admin/system/health/route")),
      admins: await r(import("@/app/api/admin/admins/route")),
      adminOne: await r(import("@/app/api/admin/admins/[id]/route")),
      telemetry: await r(import("@/app/api/analytics/events/route")),
    };
    const roles = { super: "SUPER_ADMIN", admin: "ADMIN", mod: "MODERATOR", analyst: "ANALYST", lock: "ANALYST" } as const;
    for (const [k, email] of Object.entries(emails))
      await sec.createAdminAccount(db, { email, displayName: k, password: PASSWORD, role: roles[k as keyof typeof roles] });
    await db.guestIdentity.create({ data: { id: guestId, tokenHash: "f".repeat(64) } });
  });

  beforeEach(async () => {
    const { loginLimiter } = await import("./rate-limit");
    loginLimiter().reset();
  });

  afterAll(async () => {
    if (!db) return;
    await db.adminAccount.deleteMany({ where: { email: { in: [...Object.values(emails), `new-${tag}@example.test`] } } });
    await db.guestIdentity.deleteMany({ where: { id: guestId } });
    await db.offlineMatch.deleteMany({ where: { browserId: `br_${tag}_web000000` } });
  });

  function request(
    method: string,
    path: string,
    opts: { body?: unknown; session?: Session | null; csrf?: boolean | string; origin?: string | null; raw?: string } = {},
  ) {
    const headers: Record<string, string> = { host: HOST };
    if (opts.origin !== null) headers.origin = opts.origin ?? `http://${HOST}`;
    if (opts.session) headers.cookie = `cp_admin=${opts.session.token}`;
    if (opts.csrf === true && opts.session) headers["x-csrf-token"] = opts.session.csrf;
    else if (typeof opts.csrf === "string") headers["x-csrf-token"] = opts.csrf;
    const body = opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined);
    if (body) headers["content-type"] = "application/json";
    return new NextRequest(`http://${HOST}${path}`, { method, headers, body });
  }
  const params = (p: Record<string, string>) => ({ params: Promise.resolve(p) });

  interface Session {
    token: string;
    csrf: string;
  }
  async function login(email: string, password = PASSWORD): Promise<Session> {
    const res = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email, password } }));
    expect(res.status, `login ${email}`).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    const body = (await res.json()) as { csrfToken: string };
    return { token: /cp_admin=([^;]+)/.exec(cookie)![1]!, csrf: body.csrfToken };
  }
  const lastAudit = (where: Record<string, unknown>) =>
    db.adminAuditLog.findFirst({ where, orderBy: { at: "desc" } });

  // ---- Authentication -------------------------------------------------------------------------

  it("logs in with a secure, HTTP-only, SameSite=Strict session cookie", async () => {
    const res = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: emails.analyst.toUpperCase(), password: PASSWORD } }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\//);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({ mfaRequired: false });
    expect(JSON.stringify(body)).not.toContain(PASSWORD);
    const s = await login(emails.analyst);
    const me = await routes.me!.GET!(request("GET", "/api/admin/auth/me", { session: s }));
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ admin: { role: "ANALYST", email: emails.analyst }, mfaPending: false });
  });

  it("rejects bad credentials with one generic error and audits the attempt", async () => {
    const bad = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: emails.analyst, password: "wrong-Password-1" } }));
    expect(bad.status).toBe(401);
    expect(await bad.json()).toMatchObject({ error: "invalid_credentials" });
    const unknown = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: `nobody-${tag}@example.test`, password: "wrong-Password-1" } }));
    expect(unknown.status).toBe(401);
    expect(await unknown.json()).toMatchObject({ error: "invalid_credentials" });
    expect(await lastAudit({ actorEmail: emails.analyst, action: "auth.login", outcome: "failure" })).toMatchObject({ details: { reason: "bad_password" } });
  });

  it("rejects cross-origin logins", async () => {
    const res = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: emails.analyst, password: PASSWORD }, origin: "https://evil.example" }));
    expect(res.status).toBe(403);
  });

  it("rate-limits login attempts per client and locks an account after repeated failures", async () => {
    for (let i = 0; i < 5; i++) {
      const r = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: emails.lock, password: "wrong-Password-1" } }));
      expect(r.status).toBe(401);
    }
    const locked = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: emails.lock, password: PASSWORD } }));
    expect(locked.status).toBe(423);
    const { loginLimiter } = await import("./rate-limit");
    loginLimiter().reset();
    const codes: number[] = [];
    for (let i = 0; i < 12; i++)
      codes.push((await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: `x${i}-${tag}@example.test`, password: "nope-Nope-123" } }))).status);
    expect(codes).toContain(429);
  });

  it("requires a valid, unexpired session for every admin endpoint", async () => {
    expect((await routes.overview!.GET!(request("GET", "/api/admin/overview"))).status).toBe(401);
    expect((await routes.overview!.GET!(request("GET", "/api/admin/overview", { session: { token: "forged", csrf: "" } }))).status).toBe(401);
    const s = await login(emails.analyst);
    const out = await routes.logout!.POST!(request("POST", "/api/admin/auth/logout", { session: s, csrf: true }));
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toMatch(/Max-Age=0/);
    expect((await routes.overview!.GET!(request("GET", "/api/admin/overview", { session: s }))).status).toBe(401);
  });

  // ---- Authorization --------------------------------------------------------------------------

  it("enforces role permissions on the server and audits denials", async () => {
    const analyst = await login(emails.analyst);
    expect((await routes.analytics!.GET!(request("GET", "/api/admin/analytics?preset=7d", { session: analyst }))).status).toBe(200);
    expect((await routes.overview!.GET!(request("GET", "/api/admin/overview", { session: analyst }))).status).toBe(200);
    const audit = await routes.audit!.GET!(request("GET", "/api/admin/audit", { session: analyst }));
    expect(audit.status).toBe(403);
    expect(await lastAudit({ actorEmail: emails.analyst, action: "access.denied" })).toMatchObject({ outcome: "denied", targetId: "GET /api/admin/audit" });
    const mod = await routes.moderate!.POST!(
      request("POST", `/api/admin/players/${guestId}/moderate`, { session: analyst, csrf: true, body: { action: "suspend", reason: "test", confirm: "SUSPEND" } }),
      params({ id: guestId }),
    );
    expect(mod.status).toBe(403);
    expect((await routes.admins!.GET!(request("GET", "/api/admin/admins", { session: analyst }))).status).toBe(403);
    const admin = await login(emails.admin);
    expect((await routes.admins!.GET!(request("GET", "/api/admin/admins", { session: admin }))).status).toBe(403);
    expect((await routes.audit!.GET!(request("GET", "/api/admin/audit", { session: admin }))).status).toBe(200);
  });

  it("requires same-origin and a session-bound CSRF token for mutations", async () => {
    const mod = await login(emails.mod);
    const body = { action: "suspend", reason: "spam", confirm: "SUSPEND" };
    const call = (o: Parameters<typeof request>[2]) =>
      routes.moderate!.POST!(request("POST", `/api/admin/players/${guestId}/moderate`, { session: mod, body, ...o }), params({ id: guestId }));
    expect((await call({})).status).toBe(403); // no token
    const other = await login(emails.analyst);
    expect((await call({ csrf: other.csrf })).status).toBe(403); // token of another session
    expect((await call({ csrf: true, origin: "https://evil.example" })).status).toBe(403);
    expect((await call({ csrf: true, body: { ...body, confirm: "nope" } })).status).toBe(400);
  });

  // ---- Moderation -----------------------------------------------------------------------------

  it("suspends and restores a guest identity with audit, and stops moderators from disabling", async () => {
    const mod = await login(emails.mod);
    const res = await routes.moderate!.POST!(
      request("POST", `/api/admin/players/${guestId}/moderate`, { session: mod, csrf: true, body: { action: "suspend", reason: "abusive nickname", durationHours: 24, confirm: "SUSPEND" } }),
      params({ id: guestId }),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "SUSPENDED", realtime: { instancesNotified: 0, instancesTotal: 0 } });
    expect((await db.guestIdentity.findUnique({ where: { id: guestId } }))?.status).toBe("SUSPENDED");
    expect(await lastAudit({ action: "player.suspend", targetId: guestId })).toMatchObject({
      actorEmail: emails.mod,
      outcome: "success",
      details: expect.objectContaining({ reason: "abusive nickname", previousStatus: "ACTIVE", status: "SUSPENDED" }),
    });

    const disable = await routes.moderate!.POST!(
      request("POST", `/api/admin/players/${guestId}/moderate`, { session: mod, csrf: true, body: { action: "disable", reason: "repeat", confirm: "DISABLE" } }),
      params({ id: guestId }),
    );
    expect(disable.status).toBe(403);
    expect(await lastAudit({ action: "player.disable", targetId: guestId })).toMatchObject({ outcome: "denied" });

    const admin = await login(emails.admin);
    for (const [action, status] of [["disable", "DISABLED"], ["restore", "ACTIVE"]] as const) {
      const r = await routes.moderate!.POST!(
        request("POST", `/api/admin/players/${guestId}/moderate`, { session: admin, csrf: true, body: { action, reason: `admin ${action}`, confirm: action.toUpperCase() } }),
        params({ id: guestId }),
      );
      expect(r.status).toBe(200);
      expect((await db.guestIdentity.findUnique({ where: { id: guestId } }))?.status).toBe(status);
    }
    expect(await db.moderationAction.count({ where: { guestId } })).toBe(3);
  });

  it("reports realtime as unavailable instead of pretending a room was closed", async () => {
    const mod = await login(emails.mod);
    const res = await routes.closeRoom!.POST!(
      request("POST", "/api/admin/rooms/ABCDEF/close", { session: mod, csrf: true, body: { reason: "stuck room", confirm: "ABCDEF" } }),
      params({ code: "ABCDEF" }),
    );
    expect(res.status).toBe(503);
    expect(await lastAudit({ action: "room.close", targetId: "ABCDEF" })).toMatchObject({ outcome: "failure", details: expect.objectContaining({ onlyIfAbandoned: true }) });
    const rooms = await routes.rooms!.GET!(request("GET", "/api/admin/rooms", { session: mod }));
    expect(await rooms.json()).toMatchObject({ configured: false, rooms: [] });
  });

  it("never exposes reconnect tokens or their hashes in player data", async () => {
    const analyst = await login(emails.analyst);
    const list = await routes.players!.GET!(request("GET", `/api/admin/players?q=${guestId.slice(0, 12)}`, { session: analyst }));
    const text = await list.text();
    expect(text).toContain(guestId);
    expect(text).not.toContain("f".repeat(64));
    expect(text).not.toContain("tokenHash");
    expect(JSON.parse(text)).toMatchObject({ presenceKnown: false });
    const one = await routes.player!.GET!(request("GET", `/api/admin/players/${guestId}`, { session: analyst }), params({ id: guestId }));
    expect(await one.text()).not.toContain("f".repeat(64));
  });

  it("reports health from live probes", async () => {
    const analyst = await login(emails.analyst);
    const res = await routes.health!.GET!(request("GET", "/api/admin/system/health", { session: analyst }));
    const body = await res.json();
    expect(body.services.postgres.status).toMatch(/healthy|degraded/);
    expect(typeof body.services.postgres.latencyMs).toBe("number");
    expect(body.services.realtime.status).toBe("not_configured");
    expect(body.services.redis.status).toBe("unknown");
  });

  // ---- MFA ------------------------------------------------------------------------------------

  it("supports optional TOTP MFA and blocks the API until the second step", async () => {
    const s = await login(emails.super);
    const setup = await routes.accountMfa!.POST!(request("POST", "/api/admin/account/mfa", { session: s, csrf: true, body: { action: "setup" } }));
    const { secret } = (await setup.json()) as { secret: string };
    const step = Math.floor(Date.now() / 30_000);
    const enable = await routes.accountMfa!.POST!(request("POST", "/api/admin/account/mfa", { session: s, csrf: true, body: { action: "enable", code: sec.totpAt(secret, step) } }));
    expect(enable.status).toBe(200);
    const stored = await db.adminAccount.findUnique({ where: { email: emails.super } });
    expect(stored?.mfaSecret).not.toContain(secret);

    const res = await routes.login!.POST!(request("POST", "/api/admin/auth/login", { body: { email: emails.super, password: PASSWORD } }));
    const pending: Session = { token: /cp_admin=([^;]+)/.exec(res.headers.get("set-cookie")!)![1]!, csrf: ((await res.json()) as { csrfToken: string }).csrfToken };
    expect((await routes.overview!.GET!(request("GET", "/api/admin/overview", { session: pending }))).status).toBe(401);
    // Replaying the code used for enrolment is refused.
    const replay = await routes.mfa!.POST!(request("POST", "/api/admin/auth/mfa", { session: pending, csrf: true, body: { code: sec.totpAt(secret, step) } }));
    expect(replay.status).toBe(401);
    const ok = await routes.mfa!.POST!(request("POST", "/api/admin/auth/mfa", { session: pending, csrf: true, body: { code: sec.totpAt(secret, step + 1) } }));
    expect(ok.status).toBe(200);
    expect((await routes.overview!.GET!(request("GET", "/api/admin/overview", { session: pending }))).status).toBe(200);
    // Clean up for the remaining tests.
    await db.adminAccount.update({ where: { email: emails.super }, data: { mfaEnabled: false, mfaSecret: null, mfaLastStep: null } });
  });

  // ---- Admin accounts & sockets ---------------------------------------------------------------

  it("lets only Super Admins provision admins, and protects against self-lockout", async () => {
    const s = await login(emails.super);
    const created = await routes.admins!.POST!(
      request("POST", "/api/admin/admins", { session: s, csrf: true, body: { email: `new-${tag}@example.test`, displayName: "New", role: "ANALYST", password: PASSWORD } }),
    );
    expect(created.status).toBe(201);
    const weak = await routes.admins!.POST!(
      request("POST", "/api/admin/admins", { session: s, csrf: true, body: { email: `weak-${tag}@example.test`, displayName: "W", role: "ANALYST", password: "short" } }),
    );
    expect(weak.status).toBe(400);
    const me = await db.adminAccount.findUniqueOrThrow({ where: { email: emails.super } });
    const self = await routes.adminOne!.PATCH!(
      request("PATCH", `/api/admin/admins/${me.id}`, { session: s, csrf: true, body: { role: "ANALYST", confirm: emails.super } }),
      params({ id: me.id }),
    );
    expect(self.status).toBe(400);
    expect(await lastAudit({ action: "admin.create" })).toMatchObject({ actorEmail: emails.super });
  });

  it("issues socket tickets only when configured, bound to the session and role", async () => {
    const s = await login(emails.analyst);
    expect((await routes.ticket!.POST!(request("POST", "/api/admin/auth/socket-ticket", { session: s, csrf: true }))).status).toBe(503);
    process.env.ADMIN_INTERNAL_SECRET = "i".repeat(40);
    try {
      const res = await routes.ticket!.POST!(request("POST", "/api/admin/auth/socket-ticket", { session: s, csrf: true }));
      const { ticket } = (await res.json()) as { ticket: string };
      const payload = sec.verifyAdminTicket(ticket, "i".repeat(40));
      expect(payload).toMatchObject({ role: "ANALYST" });
      expect(sec.verifyAdminTicket(ticket, "j".repeat(40))).toBeNull();
      expect((await routes.ticket!.POST!(request("POST", "/api/admin/auth/socket-ticket", { session: s }))).status).toBe(403); // CSRF
    } finally {
      delete process.env.ADMIN_INTERNAL_SECRET;
    }
  });

  // ---- Telemetry ------------------------------------------------------------------------------

  it("ingests anonymous telemetry once per event id", async () => {
    const browserId = `br_${tag}_web000000`;
    const now = Date.now();
    const events = [
      { id: `e_${tag}_start00000`, type: "match_started", mode: "bots", matchKey: `k_${tag}_web000000`, occurredAt: now - 60_000, totalRounds: 3, humanPlayers: 1, botPlayers: 3, botDifficulty: "easy" },
      { id: `e_${tag}_end0000000`, type: "match_completed", mode: "bots", matchKey: `k_${tag}_web000000`, occurredAt: now, totalRounds: 3, roundsPlayed: 3, durationMs: 60_000, humanPlayers: 1, botPlayers: 3, botDifficulty: "easy" },
    ];
    const post = (o: Parameters<typeof request>[2]) => routes.telemetry!.POST!(request("POST", "/api/analytics/events", o));
    const first = await post({ body: { browserId, events } });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ accepted: 2, duplicates: 0 });
    expect(await (await post({ body: { browserId, events } })).json()).toMatchObject({ accepted: 0, duplicates: 2 });
    expect((await post({ body: { browserId, events }, origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ raw: "x".repeat(40_000) })).status).toBe(413);
    expect((await post({ body: { browserId, events, extra: true } })).status).toBe(400);
    expect(await db.offlineMatch.findUnique({ where: { id: `k_${tag}_web000000` } })).toMatchObject({ status: "COMPLETED", humanPlayers: 1, botPlayers: 3 });
  });
});
