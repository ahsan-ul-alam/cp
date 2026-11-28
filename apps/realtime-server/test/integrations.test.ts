import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import { createPrismaClient, getLeaderboard, getStatsForGuest } from "@chor-police/database";
import type { PublicRoundResult } from "@chor-police/game-engine";
import type { PrivateRoleMessage } from "@chor-police/shared";
import { createLogger } from "../src/logger";
import { PrismaPersistence } from "../src/persistence";
import { RedisRegistry } from "../src/registry";
import { actionId, fullTable, readyAll, startServer, TestClient } from "./harness";

const DB_URL = process.env.TEST_DATABASE_URL;
const REDIS_URL = process.env.TEST_REDIS_URL;

describe.skipIf(!DB_URL)("PostgreSQL persistence", () => {
  const db = DB_URL ? createPrismaClient(DB_URL) : null;
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("persists identities, a completed match, rounds and lifetime statistics", async () => {
    const persistence = new PrismaPersistence(createPrismaClient(DB_URL!), createLogger("silent"));
    const { server, url } = await startServer({}, persistence);
    const table = await fullTable(url, { totalRounds: 1 });
    try {
      await readyAll(table);
      await table[0]!.emit("game:start", { actionId: actionId() });
      const roles = new Map<string, PrivateRoleMessage>();
      for (const c of table)
        roles.set(c.playerId!, await c.waitFor<PrivateRoleMessage>("game:private-role"));
      await Promise.all(
        table.map((c) => c.emit("game:role-revealed", { round: 1, actionId: actionId() })),
      );
      const policeId = [...roles].find(([, m]) => m.role === "police")![0];
      const chorId = [...roles].find(([, m]) => m.role === "chor")![0];
      const police = table.find((c) => c.playerId === policeId)!;
      await police.waitFor("game:guess-open");
      await police.emit("game:submit-guess", { round: 1, targetId: chorId, actionId: actionId() });
      const result = await police.waitFor<PublicRoundResult>("game:round-result");
      await table[0]!.waitFor("game:completed", () => true, 5000);
      await persistence.flush();

      const match = await db!.gameMatch.findUnique({
        where: { id: roles.get(policeId)!.matchId },
        include: {
          settings: true,
          participants: true,
          rounds: { include: { assignments: true, guess: true, scores: true } },
        },
      });
      expect(match?.status).toBe("COMPLETED");
      expect(match?.settings?.totalRounds).toBe(1);
      expect(match?.participants).toHaveLength(4);
      expect(match?.rounds).toHaveLength(1);
      expect(match?.rounds[0]!.assignments).toHaveLength(4);
      expect(match?.rounds[0]!.guess?.correct).toBe(true);
      expect(match?.rounds[0]!.scores.reduce((a, s) => a + s.points, 0)).toBe(2300);

      const stats = await getStatsForGuest(db!, policeId);
      expect(stats?.gamesPlayed).toBeGreaterThanOrEqual(1);
      expect(stats?.correctGuesses).toBeGreaterThanOrEqual(1);
      expect(stats?.roleCounts.police).toBeGreaterThanOrEqual(1);
      const board = await getLeaderboard(db!, "points", 100);
      expect(board.length).toBeGreaterThan(0);
      expect(result.points[policeId]).toBe(800);

      // The guest identity survives a server restart (token hash stored, never the token).
      const identity = table[1]!.identity!;
      const stored = await db!.guestIdentity.findUnique({ where: { id: identity.guestId } });
      expect(stored?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(stored?.tokenHash).not.toContain(identity.token);
      for (const c of table) c.close();
      await server.close();

      const second = await startServer(
        {},
        new PrismaPersistence(createPrismaClient(DB_URL!), createLogger("silent")),
      );
      const again = await new TestClient(second.url, identity).connected();
      expect(again.identity!.guestId).toBe(identity.guestId);
      again.close();
      await second.server.close();
    } finally {
      for (const c of table) c.close();
      await server.close().catch(() => {});
    }
  });
});

describe.skipIf(!REDIS_URL)("Redis coordination", () => {
  it("reserves room codes uniquely and routes joins to the owning instance", async () => {
    const prefix = `cptest:${randomBytes(4).toString("hex")}:`;
    const redis = new Redis(REDIS_URL!);
    const regA = new RedisRegistry(redis, prefix);
    expect(await regA.reserve("ABCDEF", "a")).toBe(true);
    expect(await regA.reserve("ABCDEF", "b")).toBe(false);
    expect(await regA.owner("ABCDEF")).toBe("a");
    await regA.release("ABCDEF");
    expect(await regA.owner("ABCDEF")).toBeNull();

    const a = await startServerWithRegistry("inst-a", new RedisRegistry(redis, prefix));
    const b = await startServerWithRegistry("inst-b", new RedisRegistry(redis, prefix));
    const host = await new TestClient(a.url).connected();
    const created = await host.create("Host", { isPublic: true });
    const guest = await new TestClient(b.url).connected();
    expect(await guest.join(created.room.code, "Guest")).toMatchObject({
      ok: false,
      error: { code: "ROOM_ON_OTHER_INSTANCE" },
    });
    await new Promise((r) => setTimeout(r, 50));
    const listing = await guest.emit<{ code: string }[]>("room:list", {});
    expect(listing.ok && listing.data.map((l) => l.code)).toContain(created.room.code);
    host.close();
    guest.close();
    await a.server.close();
    await b.server.close();
    await redis.del(`${prefix}public`);
    await redis.quit();
  });
});

async function startServerWithRegistry(instanceId: string, registry: RedisRegistry) {
  const { createRealtimeServer } = await import("../src/server");
  const { testConfig } = await import("./harness");
  const server = createRealtimeServer(testConfig({ instanceId }), {
    log: createLogger("silent"),
    registry,
  });
  const port = await server.listen();
  return { server, url: `http://127.0.0.1:${port}` };
}
