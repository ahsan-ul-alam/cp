import { z } from "zod";
import { MAX_ROUNDS, MIN_ROUNDS } from "./constants";

/**
 * Privacy-conscious telemetry for the browser-only modes (Play with Bots, Local pass-and-play).
 *
 * What is collected: mode, match lifecycle (start / complete / abandon), round counts, duration,
 * how many seats were human vs bot, bot difficulty, and a random per-browser analytics id.
 *
 * What is NOT collected: names, avatars, roles, guesses, scores, the guest identity, IP-derived
 * data. The schemas are `.strict()`, so a payload carrying any extra field is rejected outright.
 *
 * Local pass-and-play participants are counted (humanPlayers = 4) but never identified, and bot
 * seats are reported separately so they can never be counted as people.
 */

const opaqueId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const TELEMETRY_EVENT_TYPES = ["match_started", "match_completed", "match_abandoned"] as const;
export type TelemetryEventType = (typeof TELEMETRY_EVENT_TYPES)[number];

export const TELEMETRY_MODES = ["bots", "local"] as const;
export type TelemetryMode = (typeof TELEMETRY_MODES)[number];

/** Events older than this are rejected (keeps the dedup ledger window bounded). */
export const TELEMETRY_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
/** Tolerated client clock skew into the future. */
export const TELEMETRY_MAX_FUTURE_MS = 10 * 60 * 1000;
export const TELEMETRY_MAX_BATCH = 50;
export const TELEMETRY_MAX_DURATION_MS = 12 * 60 * 60 * 1000;

export const telemetryEventSchema = z
  .object({
    /** Client-generated unique id — the deduplication key. */
    id: opaqueId,
    type: z.enum(TELEMETRY_EVENT_TYPES),
    mode: z.enum(TELEMETRY_MODES),
    /** Random id for one match, shared by its start and end events. */
    matchKey: opaqueId,
    /** Epoch ms on the client clock. */
    occurredAt: z.number().int().positive(),
    totalRounds: z.number().int().min(MIN_ROUNDS).max(MAX_ROUNDS),
    roundsPlayed: z.number().int().min(0).max(MAX_ROUNDS).optional(),
    durationMs: z.number().int().min(0).max(TELEMETRY_MAX_DURATION_MS).optional(),
    humanPlayers: z.number().int().min(1).max(4),
    botPlayers: z.number().int().min(0).max(3),
    botDifficulty: z.enum(["easy", "medium", "hard"]).optional(),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.humanPlayers + e.botPlayers !== 4)
      ctx.addIssue({ code: "custom", message: "a table has exactly four seats" });
    if (e.mode === "bots" && (e.humanPlayers !== 1 || e.botPlayers !== 3))
      ctx.addIssue({ code: "custom", message: "bot mode is one human and three bots" });
    if (e.mode === "local" && e.botPlayers !== 0)
      ctx.addIssue({ code: "custom", message: "local mode has no bots" });
    if (e.mode === "local" && e.botDifficulty !== undefined)
      ctx.addIssue({ code: "custom", message: "local mode has no bot difficulty" });
    if (e.roundsPlayed !== undefined && e.roundsPlayed > e.totalRounds)
      ctx.addIssue({ code: "custom", message: "roundsPlayed exceeds totalRounds" });
    if (e.type !== "match_started" && (e.roundsPlayed === undefined || e.durationMs === undefined))
      ctx.addIssue({ code: "custom", message: "end events need roundsPlayed and durationMs" });
  });
export type TelemetryEvent = z.infer<typeof telemetryEventSchema>;

export const telemetryBatchSchema = z
  .object({
    /** Random per-browser analytics id. Not the guest identity and never linked to it. */
    browserId: opaqueId,
    events: z.array(z.unknown()).min(1).max(TELEMETRY_MAX_BATCH),
  })
  .strict();

export interface TelemetryIngestResult {
  accepted: number;
  duplicates: number;
  rejected: number;
  /** Ids the client can drop from its buffer (accepted, duplicate, or permanently invalid). */
  settledIds: string[];
}
