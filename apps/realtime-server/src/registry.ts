import type { Redis } from "ioredis";
import type { PublicRoomListing } from "@chor-police/shared";

/**
 * Cross-instance room bookkeeping. Room *state* lives in the owning process (the match
 * engine needs timers); the registry guarantees globally unique codes, records which
 * instance owns a room and lists public lobbies across all instances.
 *
 * Every entry is short-lived and kept alive by the owner's heartbeat (`refresh`), so a
 * crashed instance's codes and listings disappear on their own within ROOM_TTL_SEC.
 */
export interface RoomRegistry {
  reserve(code: string, instanceId: string): Promise<boolean>;
  owner(code: string): Promise<string | null>;
  /** Extend the reservation of rooms still owned by this instance. */
  refresh(codes: string[], instanceId: string): Promise<void>;
  release(code: string): Promise<void>;
  setListing(code: string, listing: PublicRoomListing | null): Promise<void>;
  listPublic(limit: number): Promise<PublicRoomListing[]>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

/** Seconds a reservation survives without a heartbeat. */
export const ROOM_TTL_SEC = 300;
/** Heartbeat period (ms): well inside the TTL. */
export const REGISTRY_HEARTBEAT_MS = 60_000;
/** Listings not refreshed for this long are treated as gone. */
const LISTING_STALE_MS = ROOM_TTL_SEC * 1000;

interface StoredListing {
  listing: PublicRoomListing;
  at: number;
}

export class MemoryRegistry implements RoomRegistry {
  private owners = new Map<string, string>();
  private listings = new Map<string, PublicRoomListing>();

  async reserve(code: string, instanceId: string): Promise<boolean> {
    if (this.owners.has(code)) return false;
    this.owners.set(code, instanceId);
    return true;
  }
  async owner(code: string): Promise<string | null> {
    return this.owners.get(code) ?? null;
  }
  async refresh(): Promise<void> {}
  async release(code: string): Promise<void> {
    this.owners.delete(code);
    this.listings.delete(code);
  }
  async setListing(code: string, listing: PublicRoomListing | null): Promise<void> {
    if (listing) this.listings.set(code, listing);
    else this.listings.delete(code);
  }
  async listPublic(limit: number): Promise<PublicRoomListing[]> {
    return [...this.listings.values()].slice(0, limit);
  }
  async ping(): Promise<boolean> {
    return true;
  }
  async close(): Promise<void> {}
}

// Extend TTL only if the key is still ours (never resurrect or steal another instance's code).
const REFRESH_IF_OWNER = `
local n = 0
for i, key in ipairs(KEYS) do
  if redis.call('GET', key) == ARGV[1] then
    redis.call('EXPIRE', key, ARGV[2])
    n = n + 1
  end
end
return n`;

export class RedisRegistry implements RoomRegistry {
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "cp:",
    private readonly now: () => number = Date.now,
  ) {}

  private key(code: string): string {
    return `${this.prefix}room:${code}`;
  }

  async reserve(code: string, instanceId: string): Promise<boolean> {
    const res = await this.redis.set(this.key(code), instanceId, "EX", ROOM_TTL_SEC, "NX");
    return res === "OK";
  }
  async owner(code: string): Promise<string | null> {
    return this.redis.get(this.key(code));
  }
  async refresh(codes: string[], instanceId: string): Promise<void> {
    if (codes.length === 0) return;
    await this.redis.eval(
      REFRESH_IF_OWNER,
      codes.length,
      ...codes.map((c) => this.key(c)),
      instanceId,
      ROOM_TTL_SEC,
    );
  }
  async release(code: string): Promise<void> {
    await this.redis.multi().del(this.key(code)).hdel(`${this.prefix}public`, code).exec();
  }
  async setListing(code: string, listing: PublicRoomListing | null): Promise<void> {
    if (listing) {
      const stored: StoredListing = { listing, at: this.now() };
      await this.redis.hset(`${this.prefix}public`, code, JSON.stringify(stored));
    } else await this.redis.hdel(`${this.prefix}public`, code);
  }
  async listPublic(limit: number): Promise<PublicRoomListing[]> {
    const all = await this.redis.hgetall(`${this.prefix}public`);
    const fresh: PublicRoomListing[] = [];
    const stale: string[] = [];
    for (const [code, raw] of Object.entries(all)) {
      try {
        const s = JSON.parse(raw) as StoredListing;
        if (s.at && this.now() - s.at <= LISTING_STALE_MS) fresh.push(s.listing);
        else stale.push(code);
      } catch {
        stale.push(code);
      }
    }
    // Garbage-collect listings left behind by crashed instances.
    if (stale.length) await this.redis.hdel(`${this.prefix}public`, ...stale).catch(() => 0);
    return fresh.slice(0, limit);
  }
  async ping(): Promise<boolean> {
    try {
      return (await this.redis.ping()) === "PONG";
    } catch {
      return false;
    }
  }
  async close(): Promise<void> {}
}
