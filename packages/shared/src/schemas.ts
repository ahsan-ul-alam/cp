import { z } from "zod";
import {
  createPresetRules,
  ROLE_IDS,
  SCORING_PRESET_IDS,
  type ScoringRules,
} from "@chor-police/game-engine";
import {
  AVATAR_IDS,
  MAX_GUESS_TIMER_SEC,
  MAX_ROLE_POINTS,
  MAX_ROUNDS,
  MIN_GUESS_TIMER_SEC,
  MIN_ROUNDS,
  NICKNAME_MAX,
  NICKNAME_MIN,
  ROOM_CODE_REGEX,
} from "./constants";

/** Strip control characters / bidi overrides and collapse whitespace. Bengali text is preserved. */
export function sanitizeText(input: string): string {
  return input
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f​‪-‮⁦-⁩﻿]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();
}

const cleanText = (min: number, max: number) =>
  z
    .string()
    .max(max * 4)
    .transform(sanitizeText)
    .pipe(z.string().min(min).max(max));

export const nicknameSchema = cleanText(NICKNAME_MIN, NICKNAME_MAX);
export const avatarSchema = z.enum(AVATAR_IDS);
export const roomCodeSchema = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .pipe(z.string().regex(ROOM_CODE_REGEX));
export const actionIdSchema = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);
export const roleIdSchema = z.enum(ROLE_IDS);

export const profileSchema = z.object({
  name: nicknameSchema,
  avatar: avatarSchema,
});
export type PlayerProfileInput = z.infer<typeof profileSchema>;

const points = z.number().int().min(-MAX_ROLE_POINTS).max(MAX_ROLE_POINTS);

const pointRuleSchema: z.ZodType<ScoringRules["outcomes"]["correct"]["babu"]> = z.lazy(() =>
  z.union([
    z.object({ kind: z.literal("base") }),
    z.object({ kind: z.literal("zero") }),
    z.object({
      kind: z.literal("roleBase"),
      role: roleIdSchema,
      multiplier: z.number().min(-10).max(10).optional(),
    }),
    z.object({ kind: z.literal("fixed"), value: points }),
    z.object({ kind: z.literal("sum"), parts: z.array(pointRuleSchema).min(1).max(4) }),
  ]),
);

const roleTable = <T extends z.ZodType>(schema: T) =>
  z.object({ babu: schema, police: schema, dakat: schema, chor: schema });

export const scoringRulesSchema = z.object({
  preset: z.enum([...SCORING_PRESET_IDS, "custom"]),
  roles: roleTable(
    z.object({
      points: points.min(0),
      name: z.object({ bn: cleanText(1, 16), en: cleanText(1, 16) }),
    }),
  ),
  outcomes: z.object({
    correct: roleTable(pointRuleSchema),
    incorrect: roleTable(pointRuleSchema),
  }),
  timeoutOutcome: z.enum(["correct", "incorrect"]),
}) satisfies z.ZodType<ScoringRules>;

export const animationSpeedSchema = z.enum(["slow", "normal", "fast"]);
export type AnimationSpeed = z.infer<typeof animationSpeedSchema>;

export const roomSettingsSchema = z.object({
  totalRounds: z.number().int().min(MIN_ROUNDS).max(MAX_ROUNDS),
  /** 0 = no timer. */
  guessTimerSec: z.union([
    z.literal(0),
    z.number().int().min(MIN_GUESS_TIMER_SEC).max(MAX_GUESS_TIMER_SEC),
  ]),
  animationSpeed: animationSpeedSchema,
  skipCinematics: z.boolean(),
  roleLanguage: z.enum(["bn", "en", "both"]),
  isPublic: z.boolean(),
  rules: scoringRulesSchema,
});
export type RoomSettings = z.infer<typeof roomSettingsSchema>;

export function defaultRoomSettings(): RoomSettings {
  return {
    totalRounds: 5,
    guessTimerSec: 30,
    animationSpeed: "normal",
    skipCinematics: false,
    roleLanguage: "both",
    isPublic: false,
    rules: createPresetRules("classic"),
  };
}

// ---- Client → server payloads ------------------------------------------------------------

export const createRoomPayload = z.object({
  profile: profileSchema,
  settings: roomSettingsSchema.partial().optional(),
});
export const joinRoomPayload = z.object({ code: roomCodeSchema, profile: profileSchema });
export const reconnectPayload = z.object({ code: roomCodeSchema });
export const emptyPayload = z.object({}).strict().optional();
export const readyPayload = z.object({ ready: z.boolean() });
export const updateSettingsPayload = z.object({ settings: roomSettingsSchema.partial() });
export const actionPayload = z.object({ actionId: actionIdSchema });
export const roundActionPayload = z.object({
  actionId: actionIdSchema,
  round: z.number().int().min(1).max(MAX_ROUNDS),
});
export const guessPayload = roundActionPayload.extend({ targetId: z.string().min(1).max(64) });
export const kickPayload = z.object({ playerId: z.string().min(1).max(64) });
