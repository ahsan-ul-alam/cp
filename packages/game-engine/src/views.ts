import { GUESSER_ROLE, type RoleId } from "./roles";
import type { GuessOutcome, ScoringRules } from "./rules";
import {
  currentRound,
  playerIdForRole,
  type MatchPhase,
  type MatchState,
  type RoundState,
} from "./match";
import { computeStandings, type Standing } from "./standings";

export interface PublicPlayer {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
}

/** A finished round — everything here is public because the roles have been revealed. */
export interface PublicRoundResult {
  number: number;
  assignments: Record<string, RoleId>;
  policeId: string;
  targetId: string | null;
  correct: boolean;
  timedOut: boolean;
  outcome: GuessOutcome;
  points: Record<string, number>;
}

/**
 * What every participant may see. Built by `toPublicView` — it NEVER contains the
 * current round's role mapping until that round has been resolved.
 */
export interface PublicMatchView {
  id: string;
  phase: MatchPhase;
  phaseSeq: number;
  phaseDeadline: number | null;
  /** Server clock at serialisation time, so clients can correct for clock skew. */
  serverNow: number;
  round: number;
  totalRounds: number;
  guessTimeoutMs: number | null;
  players: PublicPlayer[];
  totals: Record<string, number>;
  revealedPlayerIds: string[];
  /** The Police announces themselves once guessing opens. */
  policeId: string | null;
  /** Result of the most recent round, available once it is resolved. */
  lastResult: PublicRoundResult | null;
  history: PublicRoundResult[];
  rules: ScoringRules;
  standings: Standing[] | null;
}

const POLICE_PUBLIC_PHASES: readonly MatchPhase[] = ["POLICE_GUESS", "ROUND_RESULT"];

export function toPublicRoundResult(round: RoundState): PublicRoundResult | null {
  if (!round.guess || !round.outcome || !round.points) return null;
  return {
    number: round.number,
    assignments: { ...round.assignments },
    policeId: round.guess.policeId,
    targetId: round.guess.targetId,
    correct: round.guess.correct,
    timedOut: round.guess.timedOut,
    outcome: round.outcome,
    points: { ...round.points },
  };
}

export function toPublicView(state: MatchState, now: number): PublicMatchView {
  const round = currentRound(state);
  const history: PublicRoundResult[] = [];
  for (const r of state.rounds) {
    const res = toPublicRoundResult(r);
    if (res) history.push(res);
  }
  const policeId =
    round && POLICE_PUBLIC_PHASES.includes(state.phase)
      ? playerIdForRole(round, GUESSER_ROLE)
      : null;
  return {
    id: state.id,
    phase: state.phase,
    phaseSeq: state.phaseSeq,
    phaseDeadline: state.phaseDeadline,
    serverNow: now,
    round: round?.number ?? 0,
    totalRounds: state.settings.totalRounds,
    guessTimeoutMs: state.settings.guessTimeoutMs,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      isBot: p.isBot,
    })),
    totals: { ...state.totals },
    revealedPlayerIds: round ? [...round.revealed] : [],
    policeId,
    lastResult: history[history.length - 1] ?? null,
    history,
    rules: state.settings.rules,
    standings:
      state.phase === "GAME_COMPLETED" ? computeStandings(state.players, state.totals) : null,
  };
}

/** The one secret a given player is allowed to know: their own slip for the current round. */
export function privateRoleFor(
  state: MatchState,
  playerId: string,
): { round: number; role: RoleId } | null {
  const round = currentRound(state);
  if (!round) return null;
  if (state.phase === "STARTING" || state.phase === "SHUFFLING") return null;
  const role = round.assignments[playerId];
  return role ? { round: round.number, role } : null;
}
