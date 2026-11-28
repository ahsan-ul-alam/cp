import type { IncomingMessage } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type { PrivateRoleMessage, RoomView } from "@chor-police/shared";
import { loadConfig } from "../src/config";
import { clientIp } from "../src/server";
import { actionId, fullTable, readyAll, sleep, startServer, TestClient } from "./harness";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});

async function server(over: Parameters<typeof startServer>[0] = {}) {
  const s = await startServer(over);
  cleanups.push(() => s.server.close());
  return s;
}
function track<T extends TestClient | TestClient[]>(c: T): T {
  for (const x of Array.isArray(c) ? c : [c]) cleanups.push(() => x.close());
  return c;
}

describe("abandoned rooms", () => {
  it("closes a mid-match room once every human has been gone for ABANDON_MS", async () => {
    const { server: s, url } = await server({ abandonMs: 400, takeoverMs: 5000 });
    const table = track(await fullTable(url, { totalRounds: 5 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    await table[0]!.waitFor("game:private-role");
    expect(s.manager.size).toBe(1);
    expect(s.manager.activeMatches).toBe(1);
    for (const c of table) c.close();
    await sleep(250);
    expect(s.manager.size).toBe(1); // still within the grace window
    await sleep(500);
    expect(s.manager.size).toBe(0);
    expect(s.manager.activeMatches).toBe(0);
  });

  it("keeps the room if someone comes back before ABANDON_MS", async () => {
    const { server: s, url } = await server({ abandonMs: 600, takeoverMs: 5000 });
    const table = track(await fullTable(url, { totalRounds: 5 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    await table[0]!.waitFor("game:private-role");
    const id = table[1]!.identity!;
    const code = table[0]!.room!.code;
    for (const c of table) c.close();
    await sleep(200);
    const back = track(await new TestClient(url, id).connected());
    expect((await back.emit("player:reconnect", { code })).ok).toBe(true);
    await sleep(700);
    expect(s.manager.size).toBe(1);
  });

  it("frees an empty lobby immediately when its last player leaves", async () => {
    const { server: s, url } = await server();
    const host = track(await new TestClient(url).connected());
    await host.create();
    expect(s.manager.size).toBe(1);
    await host.emit("room:leave", {});
    expect(s.manager.size).toBe(0);
  });
});

describe("restart behaviour", () => {
  it("graceful shutdown tells every player the room closed", async () => {
    const s = await startServer();
    const table = track(await fullTable(s.url, { totalRounds: 3 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    await table[0]!.waitFor("game:private-role");
    const closed = Promise.all(
      table.map((c) => c.waitFor<{ reason: string }>("room:closed", () => true, 3000)),
    );
    await s.server.close();
    for (const msg of await closed) expect(msg.reason).toBe("shutdown");
  });

  it("after a restart the old room is gone: reconnect fails cleanly instead of hanging", async () => {
    const first = await startServer();
    const host = track(await new TestClient(first.url).connected());
    const { room } = await host.create();
    host.close();
    await first.server.close();

    const second = await server();
    const again = track(await new TestClient(second.url, host.identity!).connected());
    const r = await again.emit("player:reconnect", { code: room.code });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(["ROOM_NOT_FOUND", "NOT_IN_ROOM"]).toContain(r.error.code);
  });
});

describe("reconnect handling", () => {
  it("a player whose seat was taken by a bot reclaims it on reconnect", async () => {
    const { url } = await server({ takeoverMs: 150 });
    const table = track(await fullTable(url, { totalRounds: 3 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    const role = await table[2]!.waitFor<PrivateRoleMessage>("game:private-role");
    const id = table[2]!.identity!;
    const since = table[0]!.mark();
    table[2]!.close();
    const botView = await table[0]!.waitFor<RoomView>(
      "room:updated",
      (v) => !!v.players.find((p) => p.id === id.guestId)?.isBot,
      3000,
      since,
    );
    expect(botView.players.find((p) => p.id === id.guestId)?.connected).toBe(false);

    const back = track(await new TestClient(url, id).connected());
    const r = await back.emit<{ room: RoomView; privateRole: PrivateRoleMessage | null }>(
      "player:reconnect",
      {
        code: table[0]!.room!.code,
      },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const me = r.data.room.players.find((p) => p.id === id.guestId)!;
    expect(me.isBot).toBe(false);
    expect(me.connected).toBe(true);
    // Same match, same secret slip (if still in round 1).
    if (r.data.privateRole?.round === role.round) expect(r.data.privateRole.role).toBe(role.role);
  });
});

describe("connection security", () => {
  it("rate-limits creation of new guest identities per IP", async () => {
    const { url } = await server({ maxConnectionsPerIp: 1000 });
    const results: boolean[] = [];
    for (let i = 0; i < 25; i++) {
      const c = new TestClient(url);
      cleanups.push(() => c.close());
      results.push(
        await c.connected().then(
          () => true,
          () => false,
        ),
      );
      c.close();
    }
    expect(results.slice(0, 20).every(Boolean)).toBe(true);
    expect(results.slice(20).some((ok) => !ok)).toBe(true);
  });

  it("returning guests are never rate-limited by identity issuance", async () => {
    const { url } = await server({ maxConnectionsPerIp: 1000 });
    const first = await new TestClient(url).connected();
    const id = first.identity!;
    first.close();
    for (let i = 0; i < 25; i++) {
      const c = await new TestClient(url, id).connected();
      expect(c.identity!.guestId).toBe(id.guestId);
      c.close();
    }
  });

  it("caps concurrent connections per IP", async () => {
    const { url } = await server({ maxConnectionsPerIp: 3 });
    const ok = track(await Promise.all([0, 1, 2].map(() => new TestClient(url).connected())));
    expect(ok).toHaveLength(3);
    const extra = new TestClient(url);
    cleanups.push(() => extra.close());
    await expect(extra.connected()).rejects.toBeTruthy();
  });

  it("uses X-Real-IP only behind a trusted proxy and ignores spoofed X-Forwarded-For heads", () => {
    const req = (headers: Record<string, string>) =>
      ({ headers, socket: { remoteAddress: "10.0.0.9" } }) as unknown as IncomingMessage;
    expect(clientIp(req({ "x-real-ip": "1.2.3.4" }), false)).toBe("10.0.0.9");
    expect(clientIp(req({ "x-real-ip": "1.2.3.4" }), true)).toBe("1.2.3.4");
    // Client-supplied first entry is ignored; the proxy-appended last entry wins.
    expect(clientIp(req({ "x-forwarded-for": "6.6.6.6, 5.5.5.5" }), true)).toBe("5.5.5.5");
    expect(clientIp(req({}), true)).toBe("10.0.0.9");
  });
});

describe("production configuration", () => {
  it("refuses to start in production without explicit CORS origins", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/CORS_ORIGINS/);
    expect(() => loadConfig({ NODE_ENV: "production", CORS_ORIGINS: "*" })).toThrow();
    expect(() =>
      loadConfig({ NODE_ENV: "production", CORS_ORIGINS: "https://a.example/path" }),
    ).toThrow();
  });

  it("accepts a valid production config and warns about risky values", () => {
    const { config, warnings } = loadConfig({
      NODE_ENV: "production",
      CORS_ORIGINS: "https://chor.example/, http://plain.example",
      TRUST_PROXY: "1",
      GAME_TIME_SCALE: "0.5",
    });
    expect(config.corsOrigins).toEqual(["https://chor.example", "http://plain.example"]);
    expect(config.trustProxy).toBe(true);
    expect(warnings.join(" ")).toMatch(/not HTTPS/);
    expect(warnings.join(" ")).toMatch(/GAME_TIME_SCALE/);
    expect(warnings.join(" ")).toMatch(/DATABASE_URL/);
  });

  it("keeps developer defaults outside production", () => {
    const { config, warnings } = loadConfig({});
    expect(config.corsOrigins).toContain("http://localhost:3000");
    expect(config.trustProxy).toBe(false);
    expect(warnings).toEqual([]);
  });
});
