/**
 * Random number source. The engine never calls Math.random directly so that
 * production uses a cryptographically secure source and tests can be deterministic.
 */
export interface Rng {
  /** Uniform integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
}

function assertBound(maxExclusive: number): void {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0 || maxExclusive > 0x1_0000_0000) {
    throw new RangeError(`Invalid random bound: ${maxExclusive}`);
  }
}

/**
 * CSPRNG backed by Web Crypto (available in browsers and Node >= 19 as globalThis.crypto).
 * Uses rejection sampling to avoid modulo bias.
 */
export function createCryptoRng(): Rng {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
    throw new Error("Secure random source (crypto.getRandomValues) is not available");
  }
  const buf = new Uint32Array(1);
  return {
    int(maxExclusive: number): number {
      assertBound(maxExclusive);
      if (maxExclusive === 1) return 0;
      const range = 0x1_0000_0000;
      const limit = range - (range % maxExclusive);
      for (;;) {
        cryptoObj.getRandomValues(buf);
        const value = buf[0]!;
        if (value < limit) return value % maxExclusive;
      }
    },
  };
}

/** Deterministic PRNG (mulberry32) — for tests and replays only. Never use for real matches. */
export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return {
    int(maxExclusive: number): number {
      assertBound(maxExclusive);
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      const r = ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000;
      return Math.floor(r * maxExclusive);
    },
  };
}

/** Unbiased Fisher–Yates shuffle returning a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const tmp = out[i]!;
    out[i] = out[j]!;
    out[j] = tmp;
  }
  return out;
}

/** Uniform pick from a non-empty list. */
export function pick<T>(items: readonly T[], rng: Rng): T {
  if (items.length === 0) throw new RangeError("Cannot pick from an empty list");
  return items[rng.int(items.length)]!;
}
