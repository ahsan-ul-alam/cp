import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client";

export type Db = InstanceType<typeof PrismaClient>;

const globalForPrisma = globalThis as unknown as { __chorPolicePrisma?: Db };

/**
 * Create a Prisma client for the given connection string (driver adapter: node-postgres).
 * TLS: append `?sslmode=require` (or `verify-full`) to the URL for managed databases.
 */
export function createPrismaClient(connectionString: string, poolMax = 10): Db {
  const adapter = new PrismaPg({
    connectionString,
    max: poolMax,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  return new PrismaClient({ adapter });
}

/**
 * Process-wide singleton (survives Next.js dev hot reloads).
 * Returns null when DATABASE_URL is not configured — callers must degrade gracefully.
 * The web app only reads (leaderboard / own stats), so its pool is small.
 */
export function getPrisma(): Db | null {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  if (!globalForPrisma.__chorPolicePrisma) {
    const poolMax = Number(process.env.DATABASE_POOL_MAX) || 5;
    globalForPrisma.__chorPolicePrisma = createPrismaClient(url, poolMax);
  }
  return globalForPrisma.__chorPolicePrisma;
}
