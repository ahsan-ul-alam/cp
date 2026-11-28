/**
 * Ingestion for browser-only modes (bots, local pass-and-play).
 *
 * Idempotency: the client-generated event id is the AnalyticsEvent primary key and rows are
 * inserted with ON CONFLICT DO NOTHING, so a buffer that is resent after a network failure is
 * counted once. Only newly inserted events are folded into OfflineMatch.
 */
import {
  TELEMETRY_MAX_AGE_MS,
  TELEMETRY_MAX_FUTURE_MS,
  telemetryEventSchema,
  type TelemetryEvent,
  type TelemetryIngestResult,
} from "@chor-police/shared";
import type { Db } from "./client";
import { join, sql } from "./sql";
import type { OfflineMode } from "../generated/prisma/client";

const MODE: Record<TelemetryEvent["mode"], OfflineMode> = { bots: "BOTS", local: "LOCAL" };

export async function ingestTelemetry(
  db: Db,
  browserId: string,
  rawEvents: unknown[],
  now = Date.now(),
): Promise<TelemetryIngestResult> {
  const valid: TelemetryEvent[] = [];
  const settled: string[] = [];
  let rejected = 0;
  const seen = new Set<string>();

  for (const raw of rawEvents) {
    const parsed = telemetryEventSchema.safeParse(raw);
    const id = (raw as { id?: unknown } | null)?.id;
    if (!parsed.success) {
      rejected++;
      if (typeof id === "string" && id.length <= 64) settled.push(id);
      continue;
    }
    const e = parsed.data;
    if (e.occurredAt < now - TELEMETRY_MAX_AGE_MS || e.occurredAt > now + TELEMETRY_MAX_FUTURE_MS) {
      rejected++;
      settled.push(e.id);
      continue;
    }
    if (seen.has(e.id)) continue; // duplicate within the same batch
    seen.add(e.id);
    valid.push(e);
  }

  let inserted = new Set<string>();
  if (valid.length > 0) {
    const values = valid.map(
      (e) => sql`(${e.id}, ${e.type}, ${MODE[e.mode]}::"OfflineMode", ${e.matchKey}, ${browserId},
        (${new Date(e.occurredAt).toISOString()}::timestamptz AT TIME ZONE 'UTC'),
        (${new Date(now).toISOString()}::timestamptz AT TIME ZONE 'UTC'),
        ${JSON.stringify(payloadOf(e))}::jsonb)`,
    );
    const rows = await db.$queryRaw<{ id: string }[]>(sql`
      INSERT INTO "AnalyticsEvent" ("id", "type", "mode", "matchKey", "browserId", "occurredAt", "receivedAt", "payload")
      VALUES ${join(values)}
      ON CONFLICT ("id") DO NOTHING
      RETURNING "id"`);
    inserted = new Set(rows.map((r) => r.id));
  }

  const fresh = valid.filter((e) => inserted.has(e.id)).sort((a, b) => a.occurredAt - b.occurredAt);
  for (const e of fresh) {
    try {
      await foldIntoMatch(db, browserId, e);
    } catch (err) {
      // Another request created the same match row concurrently: fold again on top of it.
      if ((err as { code?: string }).code === "P2002") await foldIntoMatch(db, browserId, e);
      else throw err;
    }
  }

  return {
    accepted: inserted.size,
    duplicates: valid.length - inserted.size,
    rejected,
    settledIds: [...valid.map((e) => e.id), ...settled],
  };
}

/** Stored payload: only the whitelisted numeric/enum fields. */
function payloadOf(e: TelemetryEvent) {
  return {
    totalRounds: e.totalRounds,
    roundsPlayed: e.roundsPlayed ?? null,
    durationMs: e.durationMs ?? null,
    humanPlayers: e.humanPlayers,
    botPlayers: e.botPlayers,
    botDifficulty: e.botDifficulty ?? null,
  };
}

async function foldIntoMatch(db: Db, browserId: string, e: TelemetryEvent): Promise<void> {
  const existing = await db.offlineMatch.findUnique({ where: { id: e.matchKey } });
  // A match key belongs to the browser that started it; ignore events from anyone else.
  if (existing && (existing.browserId !== browserId || existing.mode !== MODE[e.mode])) return;

  if (e.type === "match_started") {
    if (existing) return;
    await db.offlineMatch.create({
      data: {
        id: e.matchKey,
        mode: MODE[e.mode],
        browserId,
        startedAt: new Date(e.occurredAt),
        totalRounds: e.totalRounds,
        humanPlayers: e.humanPlayers,
        botPlayers: e.botPlayers,
        botDifficulty: e.botDifficulty ?? null,
      },
    });
    return;
  }

  const status = e.type === "match_completed" ? "COMPLETED" : "ABANDONED";
  const end = {
    status,
    endedAt: new Date(e.occurredAt),
    roundsPlayed: e.roundsPlayed ?? 0,
    durationMs: e.durationMs ?? null,
  } as const;
  if (!existing) {
    // The start event was lost (blocked/expired); reconstruct the start from the duration.
    await db.offlineMatch.create({
      data: {
        id: e.matchKey,
        mode: MODE[e.mode],
        browserId,
        startedAt: new Date(e.occurredAt - (e.durationMs ?? 0)),
        totalRounds: e.totalRounds,
        humanPlayers: e.humanPlayers,
        botPlayers: e.botPlayers,
        botDifficulty: e.botDifficulty ?? null,
        ...end,
      },
    });
    return;
  }
  // The first terminal event wins.
  if (existing.status !== "IN_PROGRESS") return;
  await db.offlineMatch.update({ where: { id: e.matchKey }, data: end });
}
