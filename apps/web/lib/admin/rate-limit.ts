/**
 * Small in-memory token buckets for the web process (login attempts, telemetry ingestion).
 * Per process: with several web instances each enforces its own budget; the account lockout
 * stored in PostgreSQL is the cross-instance guard for logins.
 */
export class TokenBuckets {
  private buckets = new Map<string, { tokens: number; at: number }>();

  constructor(
    private readonly capacity: number,
    private readonly refillPerSec: number,
    private readonly maxKeys = 50_000,
  ) {}

  take(key: string, cost = 1, now = Date.now()): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      b = { tokens: this.capacity, at: now };
      this.buckets.set(key, b);
    }
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.at) / 1000) * this.refillPerSec);
    b.at = now;
    if (b.tokens < cost) return false;
    b.tokens -= cost;
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}

const g = globalThis as unknown as { __cpAdminLimiters?: Record<string, TokenBuckets> };
g.__cpAdminLimiters ??= {};

/** Process-wide limiter registry (survives dev hot reloads). */
export function limiter(name: string, capacity: number, refillPerSec: number): TokenBuckets {
  g.__cpAdminLimiters![name] ??= new TokenBuckets(capacity, refillPerSec);
  return g.__cpAdminLimiters![name]!;
}

/** Login: 10 attempts burst per client address, then one every 6 s. */
export const loginLimiter = () => limiter("login", 10, 1 / 6);
/** Telemetry: 30 batches burst per client address, then one per second. */
export const telemetryLimiter = () => limiter("telemetry", 30, 1);
