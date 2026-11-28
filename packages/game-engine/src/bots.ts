import { pick, type Rng } from "./rng";
import type { BotDifficulty } from "./match";
import type { PublicRoundResult } from "./views";

/**
 * Everything a bot is allowed to know when guessing. Deliberately contains NO role
 * assignments for the current round — bots cannot cheat because they never receive
 * the secret mapping (enforced by the type and by tests).
 */
export interface BotGuessView {
  selfId: string;
  candidateIds: readonly string[];
  /** Previously resolved, publicly revealed rounds. */
  history: readonly PublicRoundResult[];
}

export interface BotProfile {
  difficulty: BotDifficulty;
  /** Delay before peeking at their slip [min, max] ms. */
  revealDelay: [number, number];
  /** "Thinking" time before the Police bot commits [min, max] ms. */
  guessDelay: [number, number];
}

/**
 * The classic game has no deduction clues: roles are re-dealt uniformly at random each round,
 * so the past carries no information about the present. Any honest strategy therefore finds
 * the Chor with probability exactly 1/3. Difficulty changes *how* a bot plays (pace, hesitation,
 * habits), not how often it is right — making it "smarter" would require reading secret data.
 */
export const BOT_PROFILES: Record<BotDifficulty, BotProfile> = {
  easy: { difficulty: "easy", revealDelay: [1200, 3500], guessDelay: [3500, 7000] },
  medium: { difficulty: "medium", revealDelay: [800, 2500], guessDelay: [2200, 4500] },
  hard: { difficulty: "hard", revealDelay: [500, 1500], guessDelay: [1200, 2800] },
};

export function randomDelay([min, max]: [number, number], rng: Rng): number {
  if (max <= min) return min;
  return min + rng.int(max - min + 1);
}

/**
 * Choose a suspect using only public information.
 * - easy: uniformly random.
 * - medium: random, but with a human-like habit of avoiding whoever it accused last time.
 * - hard: random, but it "remembers grudges": tends to re-accuse the last Chor who escaped it.
 * Every option remains a legitimate guess; none uses hidden information.
 */
export function chooseSuspect(view: BotGuessView, difficulty: BotDifficulty, rng: Rng): string {
  const candidates = view.candidateIds.filter((id) => id !== view.selfId);
  if (candidates.length === 0) throw new Error("Bot has no one to accuse");
  if (difficulty === "easy") return pick(candidates, rng);

  const myPast = view.history.filter((r) => r.policeId === view.selfId);
  const last = myPast[myPast.length - 1];
  if (difficulty === "medium" && last?.targetId && candidates.length > 1 && rng.int(100) < 60) {
    const others = candidates.filter((c) => c !== last.targetId);
    if (others.length > 0) return pick(others, rng);
  }
  if (difficulty === "hard" && last && !last.correct && rng.int(100) < 50) {
    const escaped = Object.entries(last.assignments).find(([, role]) => role === "chor")?.[0];
    if (escaped && candidates.includes(escaped)) return escaped;
  }
  return pick(candidates, rng);
}

const BOT_NAMES = {
  bn: ["মিঠু", "টুনি", "রাজু", "পলাশ", "শিউলি", "বাবলু", "ঝুমা", "সজীব"],
  en: ["Mithu", "Tuni", "Raju", "Polash", "Shiuli", "Bablu", "Jhuma", "Sajib"],
};

export function botNames(lang: "bn" | "en", count: number, rng: Rng): string[] {
  const pool = BOT_NAMES[lang].slice();
  const out: string[] = [];
  while (out.length < count && pool.length > 0) {
    const i = rng.int(pool.length);
    out.push(pool.splice(i, 1)[0]!);
  }
  return out;
}
