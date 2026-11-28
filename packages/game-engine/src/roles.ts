/** The four paper slips of the classic game. Order is the canonical display order. */
export const ROLE_IDS = ["babu", "police", "dakat", "chor"] as const;
export type RoleId = (typeof ROLE_IDS)[number];

/** Number of seats in a match. The classic game is strictly four players. */
export const PLAYER_COUNT = 4;

/** The role that makes the guess, and the role it must find. */
export const GUESSER_ROLE: RoleId = "police";
export const TARGET_ROLE: RoleId = "chor";

export interface LocalizedName {
  bn: string;
  en: string;
}

export const DEFAULT_ROLE_NAMES: Record<RoleId, LocalizedName> = {
  babu: { bn: "বাবু", en: "Babu" },
  police: { bn: "পুলিশ", en: "Police" },
  dakat: { bn: "ডাকাত", en: "Dakat" },
  chor: { bn: "চোর", en: "Chor" },
};

export function isRoleId(value: unknown): value is RoleId {
  return typeof value === "string" && (ROLE_IDS as readonly string[]).includes(value);
}
