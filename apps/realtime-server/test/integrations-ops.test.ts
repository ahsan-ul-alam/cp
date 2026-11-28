import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { Redis } from "ioredis";
import {
  createPrismaClient,
  getLeaderboard,
  hashToken,
  setLeaderboardVisibility,
} from "@chor-police/database";
import type { PrivateRoleMessage } from "@chor-police/shared";
import { createLogger } from "../src/logger";
import { PrismaPersistence } from "../src/persistence";
import { RedisRegistry, ROOM_TTL_SEC } from "../src/registry";
import { actionId, fullTable, readyAll, startServer } from "./harness";

const DB_URL = process.env.TEST_DATABASE_URL;
const REDIS_URL = process.env.TEST_REDIS_URL;

describe.skipIf(!DB_URL)("PostgreSQL operations", () => {
  const db = DB_URL ? createPrismaClient(DB_URL) : null;
  afterAll(async () => {
    await db?.$disconnect();
  });

  it("graceful shutdown marks the live match ABANDONED (no IN_PROGRESS leftovers)", async () => {
    const persistence = new PrismaPersistence(createPrismaClient(DB_URL!), createLogger("silent"));
    const { server, url } = await startServer({}, persistence);
    const table = await fullTable(url, { totalRounds: 5 });
    await readyAll(table);
    await table[0]!.emit("game:start", { actionId: actionId() });
    const role = await table[0]!.waitFor<PrivateRoleMessage>("game:private-role");
    await new Promise((r) => setTimeout(r, 300)); // let matchStarted be written
    await server.close(); // flushes queued writes
    for (const c of table) c.close();
    const row = await db!.gameMatch.findUnique({ where: { id: role.matchId } });
    expect(row?.status).toBe("ABANDONED");
    expect(row?.completedAt).not.toBeNull();
  });

  it("the stale-match sweep only touches old IN_PROGRESS matches (crash leftovers)", async () => {
    const room = await db!.gameRoom.create({ data: { code: "SWEEPS" } });
    const old = randomUUID();
    const fresh = randomUUID();
    await db!.gameMatch.createMany({
      data: [
        {
          id: old,
          roomId: room.id,
          totalRounds: 5,
          startedAt: new Date(Date.now() - 13 * 3600_000),
        },
        { id: fresh, roomId: room.id, totalRounds: 5, startedAt: new Date() },
      ],
    });
    const persistence = new PrismaPersistence(createPrismaClient(DB_URL!), createLogger("silent"));
    expect(await persistence.sweepStaleMatches()).toBeGreaterThanOrEqual(1);
    expect((await db!.gameMatch.findUnique({ where: { id: old } }))?.status).toBe("ABANDONED");
    expect((await db!.gameMatch.findUnique({ where: { id: fresh } }))?.status).toBe("IN_PROGRESS");
    expect(await persistence.ping()).toBe(true);
    await db!.gameRoom.delete({ where: { id: room.id } });
    await persistence.close();
  });

  it("guests who opt out disappear from the public leaderboard; it never exposes ids or tokens", async () => {
    const guestId = `g_${randomBytes(18).toString("base64url")}`;
    const nickname = `Opt${randomBytes(3).toString("hex")}`;
    await db!.guestIdentity.create({ data: { id: guestId, tokenHash: hashToken("x".repeat(43)) } });
    const profile = await db!.playerProfile.create({
      data: { guestId, nickname, avatar: "tiger" },
    });
    await db!.playerStatistics.create({
      data: {
        profileId: profile.id,
        gamesPlayed: 1,
        gamesWon: 1,
        totalPoints: BigInt(9_999_999),
        highestMatchScore: 9_999_999,
      },
    });
    const visible = await getLeaderboard(db!, "points", 100);
    expect(visible.some((e) => e.nickname === nickname)).toBe(true);
    const json = JSON.stringify(visible);
    expect(json).not.toContain(guestId);
    expect(json).not.toMatch(/tokenHash|guestId/);

    await setLeaderboardVisibility(db!, guestId, false);
    expect((await getLeaderboard(db!, "points", 100)).some((e) => e.nickname === nickname)).toBe(
      false,
    );
    await db!.guestIdentity.delete({ where: { id: guestId } });
  });
});

describe.skipIf(!REDIS_URL)("Redis registry lifecycle", () => {
  it("reservations expire unless the owner heartbeats, and only the owner can refresh", async () => {
    const redis = new Redis(REDIS_URL!);
    const prefix = `cptest:${randomBytes(4).toString("hex")}:`;
    const reg = new RedisRegistry(redis, prefix);
    expect(await reg.reserve("AAAAAA", "inst-a")).toBe(true);
    const ttl0 = await redis.ttl(`${prefix}room:AAAAAA`);
    expect(ttl0).toBeGreaterThan(0);
    expect(ttl0).toBeLessThanOrEqual(ROOM_TTL_SEC);
    await redis.expire(`${prefix}room:AAAAAA`, 5);
    await reg.refresh(["AAAAAA"], "inst-b"); // not the owner → no effect
    expect(await redis.ttl(`${prefix}room:AAAAAA`)).toBeLessThanOrEqual(5);
    await reg.refresh(["AAAAAA"], "inst-a");
    expect(await redis.ttl(`${prefix}room:AAAAAA`)).toBeGreaterThan(5);
    await reg.release("AAAAAA");
    expect(await reg.ping()).toBe(true);
    await redis.quit();
  });

  it("drops public listings left behind by a crashed instance", async () => {
    const redis = new Redis(REDIS_URL!);
    const prefix = `cptest:${randomBytes(4).toString("hex")}:`;
    let now = 1_000_000;
    const reg = new RedisRegistry(redis, prefix, () => now);
    await reg.setListing("BBBBBB", {
      code: "BBBBBB",
      hostName: "x",
      playerCount: 1,
      totalRounds: 5,
    });
    expect((await reg.listPublic(10)).map((l) => l.code)).toEqual(["BBBBBB"]);
    now += (ROOM_TTL_SEC + 1) * 1000; // owner stopped heart-beating
    expect(await reg.listPublic(10)).toEqual([]);
    expect(await redis.hlen(`${prefix}public`)).toBe(0); // garbage-collected
    await redis.quit();
  });
});
