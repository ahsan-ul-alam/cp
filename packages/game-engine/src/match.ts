import { GUESSER_ROLE, PLAYER_COUNT, ROLE_IDS, TARGET_ROLE, type RoleId } from "./roles";
import { scoreRound, type GuessOutcome, type ScoringRules } from "./rules";
import { shuffle, type Rng } from "./rng";

/**
 * Every phase a room can be in. The first two are lobby phases owned by the room;
 * the rest are owned by the match state machine below.
 */
export const GAME_PHASES = [
  "WAITING_FOR_PLAYERS",
  "READY_CHECK",
  "STARTING",
  "SHUFFLING",
  "ROLE_DISTRIBUTION",
  "SECRET_ROLE_REVEAL",
  "POLICE_GUESS",
  "ROUND_RESULT",
  "NEXT_ROUND",
  "GAME_COMPLETED",
] as const;
export type GamePhase = (typeof GAME_PHASES)[number];
export type LobbyPhase = "WAITING_FOR_PLAYERS" | "READY_CHECK";
export type MatchPhase = Exclude<GamePhase, LobbyPhase>;

export type BotDifficulty = "easy" | "medium" | "hard";

export interface MatchPlayer {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
}

export interface MatchSettings {
  totalRounds: number;
  /** Police guess time limit. null = no limit. */
  guessTimeoutMs: number | null;
  rules: ScoringRules;
}

export interface RoundGuess {
  policeId: string;
  /** null when the Police timed out. */
  targetId: string | null;
  correct: boolean;
  timedOut: boolean;
  at: number;
}

export interface RoundState {
  number: number;
  /** playerId → role. SECRET until the round result. */
  assignments: Record<string, RoleId>;
  revealed: string[];
  guess: RoundGuess | null;
  outcome: GuessOutcome | null;
  points: Record<string, number> | null;
  startedAt: number;
  endedAt: number | null;
}

export interface MatchState {
  id: string;
  phase: MatchPhase;
  /** Monotonic counter bumped on every phase transition (guards stale timers). */
  phaseSeq: number;
  phaseEnteredAt: number;
  phaseDeadline: number | null;
  players: MatchPlayer[];
  settings: MatchSettings;
  rounds: RoundState[];
  totals: Record<string, number>;
  startedAt: number;
  completedAt: number | null;
}

/** Durations (ms) of the automatic phases. null = wait for an explicit action. */
export interface PhaseTimings {
  starting: number;
  shuffling: number;
  distribution: number;
  /** Max time for everyone to peek at their slip; null = wait for all. */
  revealTimeout: number | null;
  /** Auto-advance from ROUND_RESULT; null = wait for nextRound. */
  resultAuto: number | null;
  nextRound: number;
}

export const DEFAULT_TIMINGS: PhaseTimings = {
  starting: 1500,
  shuffling: 3200,
  distribution: 1400,
  revealTimeout: 20000,
  resultAuto: 15000,
  nextRound: 800,
};

export type EngineErrorCode =
  | "WRONG_PHASE"
  | "NOT_A_PLAYER"
  | "NOT_POLICE"
  | "INVALID_TARGET"
  | "ALREADY_GUESSED"
  | "STALE_ROUND"
  | "INVALID_MATCH";

export type EngineResult =
  | { ok: true; state: MatchState; changed: boolean }
  | { ok: false; error: EngineErrorCode; state: MatchState; changed: false };

export interface EngineContext {
  now: number;
  rng: Rng;
  timings: PhaseTimings;
}

function fail(state: MatchState, error: EngineErrorCode): EngineResult {
  return { ok: false, error, state, changed: false };
}

function ok(state: MatchState, changed = true): EngineResult {
  return { ok: true, state, changed };
}

export function currentRound(state: MatchState): RoundState | null {
  return state.rounds[state.rounds.length - 1] ?? null;
}

export function playerIdForRole(round: RoundState, role: RoleId): string | null {
  for (const [pid, r] of Object.entries(round.assignments)) if (r === role) return pid;
  return null;
}

function deadlineFor(phase: MatchPhase, state: MatchState, ctx: EngineContext): number | null {
  const t = ctx.timings;
  const after = (ms: number | null) => (ms === null ? null : ctx.now + ms);
  switch (phase) {
    case "STARTING":
      return after(t.starting);
    case "SHUFFLING":
      return after(t.shuffling);
    case "ROLE_DISTRIBUTION":
      return after(t.distribution);
    case "SECRET_ROLE_REVEAL":
      return after(t.revealTimeout);
    case "POLICE_GUESS":
      return after(state.settings.guessTimeoutMs);
    case "ROUND_RESULT":
      return after(t.resultAuto);
    case "NEXT_ROUND":
      return after(t.nextRound);
    case "GAME_COMPLETED":
      return null;
  }
}

function enter(state: MatchState, phase: MatchPhase, ctx: EngineContext): MatchState {
  const next: MatchState = {
    ...state,
    phase,
    phaseSeq: state.phaseSeq + 1,
    phaseEnteredAt: ctx.now,
    phaseDeadline: null,
  };
  next.phaseDeadline = deadlineFor(phase, next, ctx);
  return next;
}

function validatePlayers(players: readonly MatchPlayer[]): void {
  if (players.length !== PLAYER_COUNT) {
    throw new Error(`A match needs exactly ${PLAYER_COUNT} players, got ${players.length}`);
  }
  const ids = new Set(players.map((p) => p.id));
  if (ids.size !== players.length) throw new Error("Duplicate player ids in match");
}

export function createMatch(
  input: { id: string; players: readonly MatchPlayer[]; settings: MatchSettings },
  ctx: EngineContext,
): MatchState {
  validatePlayers(input.players);
  if (!Number.isInteger(input.settings.totalRounds) || input.settings.totalRounds < 1) {
    throw new Error("totalRounds must be a positive integer");
  }
  const totals: Record<string, number> = {};
  for (const p of input.players) totals[p.id] = 0;
  const base: MatchState = {
    id: input.id,
    phase: "STARTING",
    phaseSeq: 0,
    phaseEnteredAt: ctx.now,
    phaseDeadline: null,
    players: input.players.map((p) => ({ ...p })),
    settings: input.settings,
    rounds: [],
    totals,
    startedAt: ctx.now,
    completedAt: null,
  };
  return enter({ ...base, phaseSeq: -1 }, "STARTING", ctx);
}

/** Secretly deal the four slips. Each player gets exactly one unique role. */
export function dealRoles(players: readonly MatchPlayer[], rng: Rng): Record<string, RoleId> {
  const roles = shuffle(ROLE_IDS, rng);
  const out: Record<string, RoleId> = {};
  players.forEach((p, i) => {
    out[p.id] = roles[i]!;
  });
  return out;
}

function startRound(state: MatchState, ctx: EngineContext): MatchState {
  const round: RoundState = {
    number: state.rounds.length + 1,
    assignments: dealRoles(state.players, ctx.rng),
    revealed: [],
    guess: null,
    outcome: null,
    points: null,
    startedAt: ctx.now,
    endedAt: null,
  };
  return enter({ ...state, rounds: [...state.rounds, round] }, "SHUFFLING", ctx);
}

/**
 * Automatic transition out of the current phase (timer expiry or explicit "next").
 * `expectedSeq` makes stale/duplicate triggers harmless.
 */
export function advance(state: MatchState, ctx: EngineContext, expectedSeq?: number): EngineResult {
  if (expectedSeq !== undefined && expectedSeq !== state.phaseSeq) return ok(state, false);
  switch (state.phase) {
    case "STARTING":
    case "NEXT_ROUND":
      return ok(startRound(state, ctx));
    case "SHUFFLING":
      return ok(enter(state, "ROLE_DISTRIBUTION", ctx));
    case "ROLE_DISTRIBUTION": {
      const revealing = enter(state, "SECRET_ROLE_REVEAL", ctx);
      const round = currentRound(revealing);
      // Everyone already peeked while the slips were being dealt.
      if (round && round.revealed.length >= revealing.players.length) {
        return ok(enter(revealing, "POLICE_GUESS", ctx));
      }
      return ok(revealing);
    }
    case "SECRET_ROLE_REVEAL":
      // Reveal window closed: everyone has (or is assumed to have) seen their slip.
      return ok(enter(state, "POLICE_GUESS", ctx));
    case "POLICE_GUESS":
      return resolveGuess(state, null, ctx);
    case "ROUND_RESULT": {
      if (state.rounds.length >= state.settings.totalRounds) {
        return ok({ ...enter(state, "GAME_COMPLETED", ctx), completedAt: ctx.now });
      }
      return ok(enter(state, "NEXT_ROUND", ctx));
    }
    case "GAME_COMPLETED":
      return ok(state, false);
  }
}

/** A player has peeked at their own slip. Idempotent. */
export function revealRole(state: MatchState, playerId: string, ctx: EngineContext): EngineResult {
  if (!state.players.some((p) => p.id === playerId)) return fail(state, "NOT_A_PLAYER");
  if (state.phase !== "SECRET_ROLE_REVEAL" && state.phase !== "ROLE_DISTRIBUTION") {
    return fail(state, "WRONG_PHASE");
  }
  const round = currentRound(state);
  if (!round) return fail(state, "INVALID_MATCH");
  if (round.revealed.includes(playerId)) return ok(state, false);
  const updated: RoundState = { ...round, revealed: [...round.revealed, playerId] };
  let next: MatchState = { ...state, rounds: [...state.rounds.slice(0, -1), updated] };
  if (next.phase === "SECRET_ROLE_REVEAL" && updated.revealed.length >= next.players.length) {
    next = enter(next, "POLICE_GUESS", ctx);
  }
  return ok(next);
}

/**
 * The Police makes their single, final guess.
 * @param roundNumber optional guard against a guess meant for an earlier round.
 */
export function submitGuess(
  state: MatchState,
  playerId: string,
  targetId: string,
  ctx: EngineContext,
  roundNumber?: number,
): EngineResult {
  const round = currentRound(state);
  if (!state.players.some((p) => p.id === playerId)) return fail(state, "NOT_A_PLAYER");
  if (!round) return fail(state, "INVALID_MATCH");
  if (roundNumber !== undefined && roundNumber !== round.number) return fail(state, "STALE_ROUND");
  if (round.guess) return fail(state, "ALREADY_GUESSED");
  if (state.phase !== "POLICE_GUESS") return fail(state, "WRONG_PHASE");
  if (round.assignments[playerId] !== GUESSER_ROLE) return fail(state, "NOT_POLICE");
  if (targetId === playerId || !state.players.some((p) => p.id === targetId)) {
    return fail(state, "INVALID_TARGET");
  }
  return resolveGuess(state, targetId, ctx);
}

function resolveGuess(
  state: MatchState,
  targetId: string | null,
  ctx: EngineContext,
): EngineResult {
  const round = currentRound(state);
  if (!round || state.phase !== "POLICE_GUESS") return fail(state, "WRONG_PHASE");
  if (round.guess) return fail(state, "ALREADY_GUESSED");
  const policeId = playerIdForRole(round, GUESSER_ROLE);
  if (!policeId) return fail(state, "INVALID_MATCH");
  const timedOut = targetId === null;
  const correct = !timedOut && round.assignments[targetId] === TARGET_ROLE;
  const outcome: GuessOutcome = timedOut
    ? state.settings.rules.timeoutOutcome
    : correct
      ? "correct"
      : "incorrect";
  const points = scoreRound(round.assignments, outcome, state.settings.rules);
  const totals = { ...state.totals };
  for (const [pid, pts] of Object.entries(points)) totals[pid] = (totals[pid] ?? 0) + pts;
  const finished: RoundState = {
    ...round,
    guess: { policeId, targetId, correct, timedOut, at: ctx.now },
    outcome,
    points,
    endedAt: ctx.now,
  };
  const next = enter(
    { ...state, totals, rounds: [...state.rounds.slice(0, -1), finished] },
    "ROUND_RESULT",
    ctx,
  );
  return ok(next);
}

/** Hand a seat over to a bot (player left / never came back). Scores are kept. */
export function replaceWithBot(
  state: MatchState,
  playerId: string,
  difficulty: BotDifficulty,
): MatchState {
  return {
    ...state,
    players: state.players.map((p) =>
      p.id === playerId ? { ...p, isBot: true, botDifficulty: difficulty } : p,
    ),
  };
}

export function isMatchOver(state: MatchState): boolean {
  return state.phase === "GAME_COMPLETED";
}
