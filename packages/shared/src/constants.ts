/** Unambiguous characters for six-character room codes (no 0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_REGEX = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;

export const NICKNAME_MIN = 1;
export const NICKNAME_MAX = 20;

export const ROUND_PRESETS = [5, 10, 15, 20] as const;
export const MIN_ROUNDS = 1;
export const MAX_ROUNDS = 50;

export const MIN_GUESS_TIMER_SEC = 10;
export const MAX_GUESS_TIMER_SEC = 120;

export const MAX_ROLE_POINTS = 100_000;

/**
 * Avatars are drawn locally (emoji + colour), so no images are loaded and no
 * user-uploaded content ever reaches other players.
 */
export const AVATARS = [
  { id: "tiger", emoji: "🐯", color: "#e89a3c" },
  { id: "fish", emoji: "🐟", color: "#4f8fbf" },
  { id: "kite", emoji: "🪁", color: "#c0504d" },
  { id: "mango", emoji: "🥭", color: "#e8b83c" },
  { id: "boat", emoji: "⛵", color: "#3f7f6e" },
  { id: "lotus", emoji: "🪷", color: "#d2709a" },
  { id: "owl", emoji: "🦉", color: "#8b6b4a" },
  { id: "cricket", emoji: "🏏", color: "#5d8f3f" },
  { id: "tea", emoji: "🍵", color: "#7d9c5a" },
  { id: "rickshaw", emoji: "🛺", color: "#b8862d" },
  { id: "parrot", emoji: "🦜", color: "#3fa36b" },
  { id: "moon", emoji: "🌙", color: "#5a6aa8" },
] as const;
export type AvatarId = (typeof AVATARS)[number]["id"];
export const AVATAR_IDS = AVATARS.map((a) => a.id) as [AvatarId, ...AvatarId[]];

export function avatarById(id: string): (typeof AVATARS)[number] {
  return AVATARS.find((a) => a.id === id) ?? AVATARS[0];
}

export const ERROR_CODES = [
  "INVALID_PAYLOAD",
  "RATE_LIMITED",
  "UNAUTHORIZED",
  "ROOM_NOT_FOUND",
  "ROOM_FULL",
  "ROOM_IN_GAME",
  "ROOM_ON_OTHER_INSTANCE",
  "NOT_IN_ROOM",
  "ALREADY_IN_ROOM",
  "NOT_HOST",
  "NOT_ENOUGH_PLAYERS",
  "PLAYERS_NOT_READY",
  "SETTINGS_LOCKED",
  "WRONG_PHASE",
  "NOT_POLICE",
  "INVALID_TARGET",
  "ALREADY_GUESSED",
  "STALE_ROUND",
  "NOT_A_PLAYER",
  "INVALID_MATCH",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
