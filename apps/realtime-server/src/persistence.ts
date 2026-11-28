import {
  abandonStaleMatches,
  createPrismaClient,
  findGuestTokenHash,
  markMatchAbandoned,
  recordMatchCompletion,
  recordMatchStart,
  recordRound,
  saveGuestIdentity,
  type Db,
  type MatchCompletionRecord,
  type MatchStartRecord,
  type RoundRecord,
} from "@chor-police/database";
import type { Logger } from "./logger";

/**
 * Durable storage used by the realtime server. Game flow NEVER waits on it:
 * writes are queued per match and failures are logged, not surfaced to players.
 */
export interface Persistence {
  readonly enabled: boolean;
  findGuestTokenHash(guestId: string): Promise<string | null>;
  saveGuest(guestId: string, tokenHash: string): Promise<void>;
  matchStarted(rec: MatchStartRecord): void;
  roundResolved(rec: RoundRecord): void;
  matchCompleted(rec: MatchCompletionRecord): void;
  matchAbandoned(matchId: string): void;
  /** Resolves when all queued writes have settled (tests / graceful shutdown). */
  flush(): Promise<void>;
  /** Cheap connectivity check for /readyz. */
  ping(): Promise<boolean>;
  /** Periodic housekeeping (stale-match sweep). */
  startMaintenance(): void;
  stopMaintenance(): void;
  close(): Promise<void>;
}

export class MemoryPersistence implements Persistence {
  readonly enabled = false;
  async findGuestTokenHash(): Promise<string | null> {
    return null;
  }
  async saveGuest(): Promise<void> {}
  matchStarted(): void {}
  roundResolved(): void {}
  matchCompleted(): void {}
  matchAbandoned(): void {}
  async flush(): Promise<void> {}
  async ping(): Promise<boolean> {
    return true;
  }
  startMaintenance(): void {}
  stopMaintenance(): void {}
  async close(): Promise<void> {}
}

/**
 * A match still IN_PROGRESS this long after it started cannot be alive (rooms close after
 * ABANDON_MS without humans; 50 untimed rounds would be extreme). Such rows are left behind
 * only when a process crashed or was killed without a graceful shutdown.
 */
export const STALE_MATCH_HOURS = 12;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export class PrismaPersistence implements Persistence {
  readonly enabled = true;
  private queues = new Map<string, Promise<void>>();
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Db,
    private readonly log: Logger,
  ) {}

  static fromUrl(url: string, log: Logger, poolMax = 10): PrismaPersistence {
    return new PrismaPersistence(createPrismaClient(url, poolMax), log);
  }

  async ping(): Promise<boolean> {
    try {
      await this.db.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  /** Mark crash leftovers ABANDONED. Safe with many instances (age-based, idempotent). */
  async sweepStaleMatches(olderThanHours = STALE_MATCH_HOURS): Promise<number> {
    try {
      const n = await abandonStaleMatches(
        this.db,
        new Date(Date.now() - olderThanHours * 3600_000),
      );
      if (n > 0) this.log.info("marked stale matches abandoned", { count: n });
      return n;
    } catch (err) {
      this.log.warn("stale match sweep failed", { err: String(err) });
      return 0;
    }
  }

  startMaintenance(): void {
    if (this.sweepTimer) return;
    void this.sweepStaleMatches();
    this.sweepTimer = setInterval(() => void this.sweepStaleMatches(), SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  stopMaintenance(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
    this.sweepTimer = null;
  }

  async findGuestTokenHash(guestId: string): Promise<string | null> {
    try {
      return await findGuestTokenHash(this.db, guestId);
    } catch (err) {
      this.log.warn("db.findGuest failed", { err: String(err) });
      return null;
    }
  }

  async saveGuest(guestId: string, tokenHash: string): Promise<void> {
    try {
      await saveGuestIdentity(this.db, guestId, tokenHash);
    } catch (err) {
      this.log.warn("db.saveGuest failed", { err: String(err) });
    }
  }

  matchStarted(rec: MatchStartRecord): void {
    this.enqueue(rec.matchId, "matchStarted", () => recordMatchStart(this.db, rec));
  }

  roundResolved(rec: RoundRecord): void {
    this.enqueue(rec.matchId, "roundResolved", () => recordRound(this.db, rec));
  }

  matchCompleted(rec: MatchCompletionRecord): void {
    this.enqueue(rec.matchId, "matchCompleted", () => recordMatchCompletion(this.db, rec), true);
  }

  matchAbandoned(matchId: string): void {
    this.enqueue(matchId, "matchAbandoned", () => markMatchAbandoned(this.db, matchId), true);
  }

  async flush(): Promise<void> {
    await Promise.allSettled([...this.queues.values()]);
  }

  async close(): Promise<void> {
    await this.flush();
    await this.db.$disconnect();
  }

  /** Writes for one match run strictly in order (start → rounds → completion). */
  private enqueue(matchId: string, op: string, fn: () => Promise<void>, last = false): void {
    const prev = this.queues.get(matchId) ?? Promise.resolve();
    const next = prev
      .then(fn)
      .catch((err: unknown) =>
        this.log.error("db write failed", { op, matchId, err: String(err) }),
      );
    this.queues.set(matchId, next);
    if (last) {
      void next.finally(() => {
        if (this.queues.get(matchId) === next) this.queues.delete(matchId);
      });
    }
  }
}
