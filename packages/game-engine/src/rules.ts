import { DEFAULT_ROLE_NAMES, ROLE_IDS, type LocalizedName, type RoleId } from "./roles";

/**
 * How many points a role receives in a given outcome. Expressed as data so that
 * regional/family variants can be configured without touching multiplayer logic.
 */
export type PointRule =
  /** The role's own configured points. */
  | { kind: "base" }
  /** Nothing. */
  | { kind: "zero" }
  /** Another role's configured points, optionally scaled (e.g. -1 for a penalty). */
  | { kind: "roleBase"; role: RoleId; multiplier?: number }
  /** A fixed amount. */
  | { kind: "fixed"; value: number }
  /** The sum of several rules (e.g. own base + police base). */
  | { kind: "sum"; parts: PointRule[] };

export type GuessOutcome = "correct" | "incorrect";

export interface RoleConfig {
  points: number;
  name: LocalizedName;
}

export interface ScoringRules {
  /** Identifier of the preset these rules were derived from, or "custom". */
  preset: ScoringPresetId | "custom";
  roles: Record<RoleId, RoleConfig>;
  outcomes: Record<GuessOutcome, Record<RoleId, PointRule>>;
  /** What happens when the Police runs out of time without guessing. */
  timeoutOutcome: GuessOutcome;
}

export const SCORING_PRESET_IDS = ["classic", "chorBonus", "policePenalty"] as const;
export type ScoringPresetId = (typeof SCORING_PRESET_IDS)[number];

export const DEFAULT_ROLE_POINTS: Record<RoleId, number> = {
  babu: 1000,
  police: 800,
  dakat: 500,
  chor: 0,
};

const ALL_BASE: Record<RoleId, PointRule> = {
  babu: { kind: "base" },
  police: { kind: "base" },
  dakat: { kind: "base" },
  chor: { kind: "base" },
};

function defaultRoles(): Record<RoleId, RoleConfig> {
  const roles = {} as Record<RoleId, RoleConfig>;
  for (const id of ROLE_IDS) {
    roles[id] = { points: DEFAULT_ROLE_POINTS[id], name: { ...DEFAULT_ROLE_NAMES[id] } };
  }
  return roles;
}

/**
 * Preset rule sets.
 * - classic: the default described in the game brief. Wrong guess → Chor takes the
 *   Police's points, Police gets nothing, Babu and Dakat keep theirs.
 * - chorBonus: like classic, but a Chor who escapes keeps their own base points as well.
 * - policePenalty: a wrong guess costs the Police their points (negative score).
 */
export function createPresetRules(preset: ScoringPresetId = "classic"): ScoringRules {
  const roles = defaultRoles();
  switch (preset) {
    case "classic":
      return {
        preset,
        roles,
        outcomes: {
          correct: { ...ALL_BASE },
          incorrect: {
            babu: { kind: "base" },
            dakat: { kind: "base" },
            police: { kind: "zero" },
            chor: { kind: "roleBase", role: "police" },
          },
        },
        timeoutOutcome: "incorrect",
      };
    case "chorBonus":
      return {
        preset,
        roles,
        outcomes: {
          correct: { ...ALL_BASE },
          incorrect: {
            babu: { kind: "base" },
            dakat: { kind: "base" },
            police: { kind: "zero" },
            chor: { kind: "sum", parts: [{ kind: "base" }, { kind: "roleBase", role: "police" }] },
          },
        },
        timeoutOutcome: "incorrect",
      };
    case "policePenalty":
      return {
        preset,
        roles,
        outcomes: {
          correct: { ...ALL_BASE },
          incorrect: {
            babu: { kind: "base" },
            dakat: { kind: "base" },
            police: { kind: "roleBase", role: "police", multiplier: -1 },
            chor: { kind: "roleBase", role: "police" },
          },
        },
        timeoutOutcome: "incorrect",
      };
  }
}

export const DEFAULT_RULES: ScoringRules = createPresetRules("classic");

/** Evaluate a point rule for a role. Deterministic and side-effect free. */
export function evaluatePointRule(
  rule: PointRule,
  self: RoleId,
  rules: ScoringRules,
  depth = 0,
): number {
  if (depth > 4) throw new Error("Point rule nesting too deep");
  switch (rule.kind) {
    case "base":
      return rules.roles[self].points;
    case "zero":
      return 0;
    case "roleBase":
      return Math.round(rules.roles[rule.role].points * (rule.multiplier ?? 1));
    case "fixed":
      return Math.round(rule.value);
    case "sum":
      return rule.parts.reduce(
        (acc, part) => acc + evaluatePointRule(part, self, rules, depth + 1),
        0,
      );
  }
}

/** Points per role for a given outcome. */
export function pointsForOutcome(
  rules: ScoringRules,
  outcome: GuessOutcome,
): Record<RoleId, number> {
  const out = {} as Record<RoleId, number>;
  for (const role of ROLE_IDS) {
    out[role] = evaluatePointRule(rules.outcomes[outcome][role], role, rules);
  }
  return out;
}

/**
 * Compute this round's points per player.
 * @param assignments playerId → role
 */
export function scoreRound(
  assignments: Readonly<Record<string, RoleId>>,
  outcome: GuessOutcome,
  rules: ScoringRules,
): Record<string, number> {
  const perRole = pointsForOutcome(rules, outcome);
  const out: Record<string, number> = {};
  for (const [playerId, role] of Object.entries(assignments)) {
    out[playerId] = perRole[role];
  }
  return out;
}

/** Display name of a role in the given language, honouring custom names. */
export function roleName(rules: ScoringRules, role: RoleId, lang: "bn" | "en"): string {
  return rules.roles[role].name[lang] || DEFAULT_ROLE_NAMES[role][lang];
}

/** Structural deep clone for rules (they are plain JSON). */
export function cloneRules(rules: ScoringRules): ScoringRules {
  return JSON.parse(JSON.stringify(rules)) as ScoringRules;
}
