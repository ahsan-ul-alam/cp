import { Prisma } from "../generated/prisma/client";

/**
 * Prisma stores DateTime in `timestamp(3) without time zone` columns holding UTC wall-clock
 * time. Raw SQL must therefore compare against UTC wall-clock values explicitly, regardless of
 * the connection's TimeZone setting (the local server here runs in Asia/Dhaka).
 */
export function utc(d: Date): Prisma.Sql {
  return Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}

/** Convert a stored UTC column to local wall-clock time in `tz` (for day bucketing). */
export function localTs(column: Prisma.Sql, tz: string): Prisma.Sql {
  return Prisma.sql`((${column} AT TIME ZONE 'UTC') AT TIME ZONE ${tz})`;
}

export const sql = Prisma.sql;
export const join = Prisma.join;
export const raw = Prisma.raw;
export const empty = Prisma.empty;
export type Sql = Prisma.Sql;

/** Postgres COUNT/SUM come back as bigint or numeric strings from raw queries. */
export function num(v: unknown): number {
  if (v === null || v === undefined) return 0;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v);
  if (typeof v === "object" && v && "toNumber" in v) return (v as { toNumber(): number }).toNumber();
  return Number(v);
}

export function numOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : num(v);
}
