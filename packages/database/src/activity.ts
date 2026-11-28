/**
 * Writes made by the realtime server for monitoring and analytics. Every function here is called
 * from a fire-and-forget queue — gameplay never awaits them.
 */
import type { Db } from "./client";
import { sql, utc } from "./sql";
import type { GuestStatus } from "../generated/prisma/client";

// ---- Guest authentication & moderation state --------------------------------------------------

export interface GuestAuthRecord {
  tokenHash: string;
  status: GuestStatus;
  suspendedUntil: Date | null;
}

export async function findGuestAuth(db: Db, guestId: string): Promise<GuestAuthRecord | null> {
  return db.guestIdentity.findUnique({
    where: { id: guestId },
    select: { tokenHash: true, status: true, suspendedUntil: true },
  });
}

/** Effective status (an expired suspension counts as ACTIVE). */
export function effectiveGuestStatus(
  rec: Pick<GuestAuthRecord, "status" | "suspendedUntil">,
  now = Date.now(),
): GuestStatus {
  if (rec.status === "SUSPENDED" && rec.suspendedUntil && rec.suspendedUntil.getTime() <= now)
    return "ACTIVE";
  return rec.status;
}

// ---- Player sessions --------------------------------------------------------------------------

export interface PlayerSessionStart {
  id: string;
  guestId: string;
  instanceId: string;
  startedAt: Date;
}

export async function startPlayerSession(db: Db, s: PlayerSessionStart): Promise<void> {
  await db.$transaction([
    db.playerSession.create({
      data: { id: s.id, guestId: s.guestId, instanceId: s.instanceId, startedAt: s.startedAt, lastSeenAt: s.startedAt },
    }),
    db.guestIdentity.update({ where: { id: s.guestId }, data: { lastSeenAt: s.startedAt } }),
  ]);
}

export interface PlayerSessionUpdate {
  id: string;
  guestId: string;
  lastSeenAt: Date;
  connections: number;
  reconnects: number;
  endedAt?: Date | null;
}

export async function updatePlayerSession(db: Db, u: PlayerSessionUpdate): Promise<void> {
  await db.$transaction([
    db.playerSession.updateMany({
      where: { id: u.id },
      data: {
        lastSeenAt: u.lastSeenAt,
        connections: u.connections,
        reconnects: u.reconnects,
        ...(u.endedAt !== undefined ? { endedAt: u.endedAt } : {}),
      },
    }),
    db.guestIdentity.updateMany({ where: { id: u.guestId }, data: { lastSeenAt: u.lastSeenAt } }),
  ]);
}

/** Periodic keep-alive for every open session on an instance (one statement). */
export async function heartbeatPlayerSessions(db: Db, ids: string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.playerSession.updateMany({ where: { id: { in: ids }, endedAt: null }, data: { lastSeenAt: at } });
}

/** Close the sessions an instance left open (e.g. on shutdown). */
export async function endPlayerSessions(db: Db, ids: string[], at: Date): Promise<void> {
  if (ids.length === 0) return;
  await db.playerSession.updateMany({ where: { id: { in: ids }, endedAt: null }, data: { endedAt: at, lastSeenAt: at } });
}

// ---- Presence samples -------------------------------------------------------------------------

export interface PresenceSampleRecord {
  instanceId: string;
  at: Date;
  onlinePlayers: number;
  sockets: number;
  activeRooms: number;
  playersInMatches: number;
}

export async function writePresenceSample(db: Db, s: PresenceSampleRecord): Promise<void> {
  const { instanceId, at, ...values } = s;
  await db.presenceSample.upsert({
    where: { instanceId_at: { instanceId, at } },
    create: s,
    update: values,
  });
}

// ---- Room lifecycle ---------------------------------------------------------------------------

export interface RoomOpenRecord {
  id: string;
  code: string;
  isPublic: boolean;
  createdAt: Date;
}

export async function recordRoomOpened(db: Db, r: RoomOpenRecord): Promise<void> {
  await db.gameRoom.upsert({
    where: { id: r.id },
    create: { id: r.id, code: r.code, isPublic: r.isPublic, createdAt: r.createdAt },
    update: {},
  });
}

export async function recordRoomClosed(
  db: Db,
  r: RoomOpenRecord & { closedAt: Date; reason: string },
): Promise<void> {
  await db.gameRoom.upsert({
    where: { id: r.id },
    create: {
      id: r.id,
      code: r.code,
      isPublic: r.isPublic,
      createdAt: r.createdAt,
      closedAt: r.closedAt,
      closeReason: r.reason.slice(0, 32),
    },
    update: { closedAt: r.closedAt, closeReason: r.reason.slice(0, 32) },
  });
}

// ---- Errors -----------------------------------------------------------------------------------

export interface SystemErrorRecord {
  source: string;
  instanceId?: string | null;
  code: string;
  message: string;
  context?: Record<string, unknown> | null;
  at?: Date;
}

const ERROR_DEDUP_WINDOW_MS = 10 * 60 * 1000;

/** Repeated identical errors within ten minutes increment a counter instead of adding rows. */
export async function recordSystemError(db: Db, e: SystemErrorRecord): Promise<void> {
  const at = e.at ?? new Date();
  const message = e.message.slice(0, 1000);
  const existing = await db.systemErrorLog.findFirst({
    where: {
      source: e.source,
      code: e.code,
      message,
      instanceId: e.instanceId ?? null,
      lastSeenAt: { gte: new Date(at.getTime() - ERROR_DEDUP_WINDOW_MS) },
    },
    orderBy: { lastSeenAt: "desc" },
    select: { id: true },
  });
  if (existing) {
    await db.systemErrorLog.update({
      where: { id: existing.id },
      data: { count: { increment: 1 }, lastSeenAt: at },
    });
    return;
  }
  await db.systemErrorLog.create({
    data: {
      source: e.source.slice(0, 32),
      instanceId: e.instanceId ?? null,
      code: e.code.slice(0, 64),
      message,
      context: (e.context ?? undefined) as object | undefined,
      firstSeenAt: at,
      lastSeenAt: at,
    },
  });
}

// ---- Retention & housekeeping -----------------------------------------------------------------

/** Day counts; 0 disables deletion for that table ("keep forever"). */
export interface RetentionPolicy {
  analyticsEventDays: number;
  playerSessionDays: number;
  presenceSampleDays: number;
  systemErrorDays: number;
  /** Expired / revoked admin sessions are deleted after this many days. */
  adminSessionDays: number;
  /** Open sessions with no heartbeat for this long are closed at their last heartbeat. */
  staleSessionMinutes: number;
  // Crash-leftover IN_PROGRESS matches are handled by the realtime server's existing hourly
  // sweep (abandonStaleMatches in repository.ts), so they are deliberately not duplicated here.
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  analyticsEventDays: 90,
  playerSessionDays: 400,
  presenceSampleDays: 120,
  systemErrorDays: 30,
  adminSessionDays: 30,
  staleSessionMinutes: 20,
};

export interface MaintenanceResult {
  analyticsEvents: number;
  playerSessions: number;
  presenceSamples: number;
  systemErrors: number;
  adminSessions: number;
  staleSessionsClosed: number;
}

const BATCH = 5000;
const MAX_BATCHES = 40;

async function deleteInBatches(db: Db, table: string, column: string, before: Date | null): Promise<number> {
  if (!before) return 0; // retention disabled for this table
  // Identifiers come from the fixed list below, never from input.
  const t = `"${table}"`;
  const c = `"${column}"`;
  let total = 0;
  for (let i = 0; i < MAX_BATCHES; i++) {
    const n = await db.$executeRawUnsafe(
      `DELETE FROM ${t} WHERE ctid IN (SELECT ctid FROM ${t} WHERE ${c} < ($1::timestamptz AT TIME ZONE 'UTC') LIMIT ${BATCH})`,
      before.toISOString(),
    );
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

/**
 * Applies the retention policy and closes sessions orphaned by a crashed instance. Deletes only
 * detailed activity/telemetry/ops tables; matches, rounds, statistics, offline match summaries
 * and the audit log are never deleted here.
 */
export async function runMaintenance(
  db: Db,
  policy: RetentionPolicy = DEFAULT_RETENTION,
  now = new Date(),
): Promise<MaintenanceResult> {
  // 0 (or any non-positive / non-finite value) means "keep forever" for that table.
  const daysAgo = (d: number) =>
    Number.isFinite(d) && d > 0 ? new Date(Math.max(0, now.getTime() - d * 86_400_000)) : null;

  const staleSessionsClosed = await db.$executeRaw(sql`
    UPDATE "PlayerSession" SET "endedAt" = "lastSeenAt"
    WHERE "endedAt" IS NULL AND "lastSeenAt" < ${utc(new Date(now.getTime() - policy.staleSessionMinutes * 60_000))}`);

  return {
    staleSessionsClosed,
    analyticsEvents: await deleteInBatches(db, "AnalyticsEvent", "receivedAt", daysAgo(policy.analyticsEventDays)),
    playerSessions: await deleteInBatches(db, "PlayerSession", "startedAt", daysAgo(policy.playerSessionDays)),
    presenceSamples: await deleteInBatches(db, "PresenceSample", "at", daysAgo(policy.presenceSampleDays)),
    systemErrors: await deleteInBatches(db, "SystemErrorLog", "lastSeenAt", daysAgo(policy.systemErrorDays)),
    adminSessions: daysAgo(policy.adminSessionDays)
      ? (await db.adminSession.deleteMany({ where: { expiresAt: { lt: daysAgo(policy.adminSessionDays)! } } })).count
      : 0,
  };
}

export async function pingDatabase(db: Db): Promise<number> {
  const t = performance.now();
  await db.$queryRaw`SELECT 1`;
  return Math.round((performance.now() - t) * 10) / 10;
}
