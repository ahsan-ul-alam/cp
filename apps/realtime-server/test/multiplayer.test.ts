import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PublicRoundResult } from "@chor-police/game-engine";
import type { MatchCompletedMessage, PrivateRoleMessage, RoomView } from "@chor-police/shared";
import type { RealtimeServer } from "../src/server";
import { actionId, fullTable, readyAll, sleep, startServer, TestClient } from "./harness";

let server: RealtimeServer;
let url: string;
const clients: TestClient[] = [];

function track<T extends TestClient | TestClient[]>(c: T): T {
  if (Array.isArray(c)) clients.push(...c);
  else clients.push(c);
  return c;
}

beforeEach(async () => {
  ({ server, url } = await startServer());
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await server.close();
});

/** Every client's own role for a round (as delivered privately). */
async function rolesFor(
  table: TestClient[],
  round: number,
): Promise<Map<string, PrivateRoleMessage>> {
  const out = new Map<string, PrivateRoleMessage>();
  for (const c of table) {
    const msg = await c.waitFor<PrivateRoleMessage>("game:private-role", (m) => m.round === round);
    out.set(c.playerId!, msg);
  }
  return out;
}

async function revealAll(table: TestClient[], round: number): Promise<void> {
  await Promise.all(
    table.map((c) => c.emit("game:role-revealed", { round, actionId: actionId() })),
  );
}

describe("rooms & lobby", () => {
  it("creates a room with a valid six-character code and issues a guest identity", async () => {
    const host = track(await new TestClient(url).connected());
    expect(host.identity?.guestId).toMatch(/^g_/);
    const { room, playerId } = await host.create();
    expect(room.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(room.players).toHaveLength(1);
    expect(room.hostId).toBe(playerId);
    expect(room.phase).toBe("WAITING_FOR_PLAYERS");
    await host.waitFor("room:created");
  });

  it("joins up to four players, then rejects with ROOM_FULL; unknown and malformed codes fail", async () => {
    const table = track(await fullTable(url));
    const code = table[0]!.room!.code;
    const view = await table[0]!.waitFor<RoomView>("room:updated", (r) => r.players.length === 4);
    expect(view.phase).toBe("READY_CHECK");
    expect(new Set(view.players.map((p) => p.seat))).toEqual(new Set([0, 1, 2, 3]));

    const fifth = track(await new TestClient(url).connected());
    expect(await fifth.join(code, "Extra")).toMatchObject({
      ok: false,
      error: { code: "ROOM_FULL" },
    });
    expect(await fifth.join("ZZZZZZ", "Extra")).toMatchObject({
      ok: false,
      error: { code: "ROOM_NOT_FOUND" },
    });
    expect(await fifth.join("abc", "Extra")).toMatchObject({
      ok: false,
      error: { code: "INVALID_PAYLOAD" },
    });
  });

  it("does not create duplicate seats for the same identity; the newest connection wins", async () => {
    const host = track(await new TestClient(url).connected());
    const { room } = await host.create();
    const a = track(await new TestClient(url).connected());
    await a.join(room.code, "Asha");
    const twin = track(await new TestClient(url, a.identity!).connected());
    expect(twin.identity?.guestId).toBe(a.identity!.guestId);
    const r = await twin.join(room.code, "Asha");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.room.players).toHaveLength(2);
    await a.waitFor("session:replaced");
  });

  it("only the host can start / change settings / kick; start needs four ready, connected players", async () => {
    const table = track(await fullTable(url));
    const [host, b] = table as [TestClient, TestClient];
    expect(await b.emit("game:start", { actionId: actionId() })).toMatchObject({
      ok: false,
      error: { code: "NOT_HOST" },
    });
    expect(await host.emit("game:start", { actionId: actionId() })).toMatchObject({
      ok: false,
      error: { code: "PLAYERS_NOT_READY" },
    });
    expect(await b.emit("room:update-settings", { settings: { totalRounds: 10 } })).toMatchObject({
      ok: false,
      error: { code: "NOT_HOST" },
    });
    expect(await b.emit("room:kick", { playerId: host.playerId })).toMatchObject({
      ok: false,
      error: { code: "NOT_HOST" },
    });
    expect(
      await host.emit("room:update-settings", { settings: { totalRounds: 999 } }),
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_PAYLOAD" },
    });
    expect((await host.emit("room:update-settings", { settings: { totalRounds: 2 } })).ok).toBe(
      true,
    );
    await readyAll(table);
    expect((await host.emit("game:start", { actionId: actionId() })).ok).toBe(true);
    // Settings are locked once the match starts.
    expect(await host.emit("room:update-settings", { settings: { totalRounds: 3 } })).toMatchObject(
      {
        ok: false,
        error: { code: "SETTINGS_LOCKED" },
      },
    );
    // Late joiners are refused.
    const late = track(await new TestClient(url).connected());
    expect((await late.join(host.room!.code, "Late")).ok).toBe(false);
  });

  it("transfers host when the host disconnects, and frees the seat after the lobby grace period", async () => {
    const table = track(await fullTable(url));
    const [host, b] = table as [TestClient, TestClient];
    const hostId = host.playerId!;
    const since = b.mark();
    host.close();
    const v = await b.waitFor<RoomView>("room:updated", (r) => r.hostId !== hostId, 3000, since);
    expect(v.hostId).toBe(b.playerId);
    const gone = await b.waitFor<RoomView>(
      "room:updated",
      (r) => r.players.length === 3,
      3000,
      since,
    );
    expect(gone.players.some((p) => p.id === hostId)).toBe(false);
    await b.waitFor("player:left", (p: { playerId: string }) => p.playerId === hostId);
  });

  it("lists public lobbies only", async () => {
    const a = track(await new TestClient(url).connected());
    const pub = await a.create("Pub", { isPublic: true });
    const b = track(await new TestClient(url).connected());
    await b.create("Priv");
    await sleep(30);
    const r = await b.emit<{ code: string }[]>("room:list", {});
    expect(r.ok && r.data.map((l) => l.code)).toEqual([pub.room.code]);
  });
});

describe("full online match", () => {
  it("plays a complete 2-round match with a correct and an incorrect guess, then rematches", async () => {
    const table = track(await fullTable(url, { totalRounds: 2 }));
    const [host] = table as [TestClient];
    await readyAll(table);
    expect((await host.emit("game:start", { actionId: actionId() })).ok).toBe(true);

    // ---- Round 1: correct guess
    const roles1 = await rolesFor(table, 1);
    expect(new Set([...roles1.values()].map((m) => m.role))).toEqual(
      new Set(["babu", "police", "dakat", "chor"]),
    );
    await revealAll(table, 1);
    const policeId = [...roles1].find(([, m]) => m.role === "police")![0];
    const chorId = [...roles1].find(([, m]) => m.role === "chor")![0];
    const police = table.find((c) => c.playerId === policeId)!;
    const open = await host.waitFor<{ policeId: string }>("game:guess-open", () => true);
    expect(open.policeId).toBe(policeId);

    const notPolice = table.find((c) => c.playerId !== policeId)!;
    expect(
      await notPolice.emit("game:submit-guess", {
        round: 1,
        targetId: chorId,
        actionId: actionId(),
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "NOT_POLICE" },
    });
    expect(
      await police.emit("game:submit-guess", {
        round: 1,
        targetId: policeId,
        actionId: actionId(),
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_TARGET" },
    });
    expect(
      (await police.emit("game:submit-guess", { round: 1, targetId: chorId, actionId: actionId() }))
        .ok,
    ).toBe(true);
    const r1 = await host.waitFor<PublicRoundResult>("game:round-result", (r) => r.number === 1);
    expect(r1.correct).toBe(true);
    expect(r1.points[policeId]).toBe(800);
    expect(r1.points[chorId]).toBe(0);

    // Non-host cannot skip the result; host can.
    expect(
      await notPolice.emit("game:next-round", { round: 1, actionId: actionId() }),
    ).toMatchObject(notPolice === host ? { ok: true } : { ok: false, error: { code: "NOT_HOST" } });
    await host.emit("game:next-round", { round: 1, actionId: actionId() });

    // ---- Round 2: deliberately wrong guess
    const roles2 = await rolesFor(table, 2);
    await revealAll(table, 2);
    const police2Id = [...roles2].find(([, m]) => m.role === "police")![0];
    const chor2Id = [...roles2].find(([, m]) => m.role === "chor")![0];
    const innocent = [...roles2].find(([, m]) => m.role === "babu" || m.role === "dakat")![0];
    const police2 = table.find((c) => c.playerId === police2Id)!;
    await police2.waitFor("game:guess-open", (d: { round: number }) => d.round === 2);
    expect(
      (
        await police2.emit("game:submit-guess", {
          round: 2,
          targetId: innocent,
          actionId: actionId(),
        })
      ).ok,
    ).toBe(true);
    const r2 = await host.waitFor<PublicRoundResult>("game:round-result", (r) => r.number === 2);
    expect(r2.correct).toBe(false);
    expect(r2.points[police2Id]).toBe(0);
    expect(r2.points[chor2Id]).toBe(800);

    // ---- Completion (result auto-advances)
    const done = await host.waitFor<MatchCompletedMessage>("game:completed");
    const expectedTotals = new Map<string, number>();
    for (const r of [r1, r2])
      for (const [pid, pts] of Object.entries(r.points))
        expectedTotals.set(pid, (expectedTotals.get(pid) ?? 0) + pts);
    for (const s of done.standings) expect(s.total).toBe(expectedTotals.get(s.playerId));
    const top = Math.max(...expectedTotals.values());
    expect(done.standings.filter((s) => s.isWinner).every((s) => s.total === top)).toBe(true);
    const finalView = await host.waitFor<RoomView>("room:updated", (v) => v.status === "completed");
    expect(finalView.phase).toBe("GAME_COMPLETED");

    // ---- Rematch → lobby with same four players
    const b = table[1]!;
    expect(await b.emit("game:rematch", { actionId: actionId() })).toMatchObject({
      ok: false,
      error: { code: "NOT_HOST" },
    });
    const since = host.mark();
    expect((await host.emit("game:rematch", { actionId: actionId() })).ok).toBe(true);
    const lobby = await host.waitFor<RoomView>(
      "room:updated",
      (v) => v.status === "lobby" && v.match === null,
      3000,
      since,
    );
    expect(lobby.players).toHaveLength(4);
    expect(lobby.players.filter((p) => !p.isHost).every((p) => !p.isReady)).toBe(true);
  });

  it("never leaks another player's role before the official reveal", async () => {
    const table = track(await fullTable(url, { totalRounds: 1 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    const roles = await rolesFor(table, 1);
    await revealAll(table, 1);
    const police = table.find((c) => roles.get(c.playerId!)!.role === "police")!;
    const chorId = [...roles].find(([, m]) => m.role === "chor")![0];
    await police.waitFor("game:guess-open");
    await police.emit("game:submit-guess", { round: 1, targetId: chorId, actionId: actionId() });
    await table[0]!.waitFor("game:round-result");
    await sleep(50);

    for (const c of table) {
      // The official reveal = the first event announcing the resolved round.
      const resultIdx = c.events.findIndex(
        (e) =>
          e.name === "game:round-result" ||
          JSON.stringify(e.payload ?? null).includes('"phase":"ROUND_RESULT"'),
      );
      expect(resultIdx).toBeGreaterThan(-1);
      const before = c.events.slice(0, resultIdx);
      const privates = before.filter((e) => e.name === "game:private-role");
      expect(privates).toHaveLength(1);
      expect((privates[0]!.payload as PrivateRoleMessage).role).toBe(roles.get(c.playerId!)!.role);
      for (const e of before) {
        if (e.name === "game:private-role") continue;
        const json = JSON.stringify(e.payload);
        expect(json).not.toContain('"assignments"');
        for (const [pid, msg] of roles) {
          if (pid === c.playerId) continue;
          // No event pairs another player's id with their role.
          expect(json).not.toContain(`"${pid}":"${msg.role}"`);
        }
      }
    }
  });

  it("handles racing guesses: exactly one wins, duplicates with the same actionId are idempotent", async () => {
    const table = track(await fullTable(url, { totalRounds: 1 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    const roles = await rolesFor(table, 1);
    await revealAll(table, 1);
    const policeId = [...roles].find(([, m]) => m.role === "police")![0];
    const police = table.find((c) => c.playerId === policeId)!;
    const others = [...roles.keys()].filter((id) => id !== policeId);
    await police.waitFor("game:guess-open");

    const sameId = actionId();
    const results = await Promise.all([
      police.emit("game:submit-guess", { round: 1, targetId: others[0], actionId: sameId }),
      police.emit("game:submit-guess", { round: 1, targetId: others[0], actionId: sameId }),
      police.emit("game:submit-guess", { round: 1, targetId: others[1], actionId: actionId() }),
      police.emit("game:submit-guess", { round: 1, targetId: others[2], actionId: actionId() }),
    ]);
    expect(results[0]).toEqual(results[1]);
    expect(results.filter((r) => r.ok)).toHaveLength(2); // the two identical (replayed) submissions
    expect(results[0]!.ok).toBe(true);
    for (const r of results.slice(2))
      expect(r).toMatchObject({ ok: false, error: { code: "ALREADY_GUESSED" } });
    await sleep(60);
    expect(police.events.filter((e) => e.name === "game:round-result")).toHaveLength(1);
  });

  it("rejects wrong-phase actions, stale rounds, unknown events and score tampering", async () => {
    const table = track(await fullTable(url, { totalRounds: 1 }));
    const [host, b] = table as [TestClient, TestClient];
    expect(
      await b.emit("game:submit-guess", {
        round: 1,
        targetId: host.playerId,
        actionId: actionId(),
      }),
    ).toMatchObject({
      ok: false,
      error: { code: "WRONG_PHASE" },
    });
    expect(await b.emit("game:role-revealed", { round: 1, actionId: actionId() })).toMatchObject({
      ok: false,
    });
    await readyAll(table);
    await host.emit("game:start", { actionId: actionId() });
    await rolesFor(table, 1);
    expect(await b.emit("game:role-revealed", { round: 7, actionId: actionId() })).toMatchObject({
      ok: false,
      error: { code: "STALE_ROUND" },
    });
    // There is no API to set scores or roles; unknown events are simply ignored.
    (b.socket.emit as (e: string, p: unknown) => void)("game:set-score", {
      playerId: b.playerId,
      points: 999999,
    });
    (b.socket.emit as (e: string, p: unknown) => void)("game:private-role", { role: "babu" });
    await sleep(50);
    const view = await b.waitFor<RoomView>("room:updated", (v) => v.match !== null);
    expect(Object.values(view.match!.totals).every((t) => t === 0)).toBe(true);
    // Malformed payloads.
    expect(await b.emit("game:submit-guess", { round: "1", targetId: 5 })).toMatchObject({
      ok: false,
      error: { code: "INVALID_PAYLOAD" },
    });
    expect(await b.emit("player:ready", null)).toMatchObject({
      ok: false,
      error: { code: "INVALID_PAYLOAD" },
    });
  });
});

describe("access, reconnects & resilience", () => {
  it("outsiders cannot act on a room, and forged tokens get a fresh identity", async () => {
    const table = track(await fullTable(url, { totalRounds: 1 }));
    const outsider = track(await new TestClient(url).connected());
    expect(await outsider.emit("game:start", { actionId: actionId() })).toMatchObject({
      ok: false,
      error: { code: "NOT_IN_ROOM" },
    });
    expect(await outsider.emit("player:reconnect", { code: table[0]!.room!.code })).toMatchObject({
      ok: false,
      error: { code: "NOT_IN_ROOM" },
    });
    const forged = track(
      await new TestClient(url, {
        guestId: table[1]!.identity!.guestId,
        token: "x".repeat(43),
      }).connected(),
    );
    expect(forged.identity!.guestId).not.toBe(table[1]!.identity!.guestId);
    expect(await forged.emit("player:reconnect", { code: table[0]!.room!.code })).toMatchObject({
      ok: false,
    });
  });

  it("restores seat, state and private role after a mid-match reconnect", async () => {
    const table = track(await fullTable(url, { totalRounds: 1 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    const roles = await rolesFor(table, 1);
    const dropped = table[2]!;
    const identity = dropped.identity!;
    dropped.close();
    await table[0]!.waitFor(
      "player:connection-updated",
      (d: { connected: boolean }) => d.connected === false,
    );

    const back = track(await new TestClient(url, identity).connected());
    expect(back.identity!.guestId).toBe(identity.guestId);
    const r = await back.emit<{
      room: RoomView;
      privateRole: PrivateRoleMessage | null;
      playerId: string;
    }>("player:reconnect", { code: table[0]!.room!.code });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.playerId).toBe(identity.guestId);
    expect(r.data.room.status).toBe("in-game");
    expect(r.data.privateRole?.role).toBe(roles.get(identity.guestId)!.role);
    const me = r.data.room.players.find((p) => p.id === identity.guestId)!;
    expect(me.connected).toBe(true);
  });

  it("a bot takes over a seat whose player leaves mid-match so the game can finish", async () => {
    const table = track(await fullTable(url, { totalRounds: 1, guessTimerSec: 0 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    const roles = await rolesFor(table, 1);
    const policeId = [...roles].find(([, m]) => m.role === "police")![0];
    const police = table.find((c) => c.playerId === policeId)!;
    const watcher = table.find((c) => c !== police)!;
    // The Police walks away; their seat is played by a bot that makes the guess.
    expect((await police.emit("room:leave", {})).ok).toBe(true);
    const left = await watcher.waitFor<{ replacedByBot: boolean }>("player:left");
    expect(left.replacedByBot).toBe(true);
    for (const c of table)
      if (c !== police) await c.emit("game:role-revealed", { round: 1, actionId: actionId() });
    const result = await watcher.waitFor<PublicRoundResult>("game:round-result", () => true, 8000);
    expect(result.policeId).toBe(policeId);
    expect(result.timedOut).toBe(false);
  });

  it("guess timer expiry resolves the round as an escaped Chor", async () => {
    // 10s timer × 0.05 time scale = 0.5s
    const table = track(await fullTable(url, { totalRounds: 1, guessTimerSec: 10 }));
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    await rolesFor(table, 1);
    await revealAll(table, 1);
    const r = await table[0]!.waitFor<PublicRoundResult>("game:round-result", () => true, 4000);
    expect(r.timedOut).toBe(true);
    expect(r.correct).toBe(false);
    expect(r.outcome).toBe("incorrect");
  });

  it("rejects browser origins that are not allowed", async () => {
    const bad = new TestClient(url, undefined, { origin: "https://evil.example" });
    await expect(bad.connected()).rejects.toBeTruthy();
    bad.close();
  });
});
