import {
  computeMatchStats,
  computeStandings,
  currentRound,
  GUESSER_ROLE,
  playerIdForRole,
  toPublicRoundResult,
  type MatchPhase,
  type MatchState,
  type PlayerMatchStats,
  type PublicMatchView,
  type PublicRoundResult,
  type RoleId,
  type ScoringRules,
  type Standing,
} from "@chor-police/game-engine";
import type { PrivateRoleMessage, RoomView } from "@chor-police/shared";

export type GameMode = "online" | "bots" | "local";

export interface SeatVM {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  connected: boolean;
  isHost: boolean;
  isViewer: boolean;
  total: number;
  hasRevealed: boolean;
}

/** Everything the game screen renders, independent of where the authority lives. */
export interface GameVM {
  mode: GameMode;
  matchId: string;
  phase: MatchPhase;
  /** Bumped on every phase transition. */
  phaseSeq: number;
  /** Deadline in the *local* clock (skew-corrected), or null. */
  deadline: number | null;
  round: number;
  totalRounds: number;
  /** Police time limit in seconds (null = untimed). */
  guessSeconds: number | null;
  /** Seat order (index 0..3). */
  seats: SeatVM[];
  viewerId: string | null;
  /** The viewer's own slip for the current round (never anyone else's before the result). */
  viewerRole: RoleId | null;
  viewerHasRevealed: boolean;
  policeId: string | null;
  /** Result of the current round (only once resolved). */
  result: PublicRoundResult | null;
  history: PublicRoundResult[];
  totals: Record<string, number>;
  rules: ScoringRules;
  standings: Standing[] | null;
  stats: PlayerMatchStats[] | null;
  /** Viewer may skip the result / start rematch. */
  canAdvance: boolean;
  roleLanguage: "bn" | "en" | "both";
  /** Visual pacing. */
  animationScale: number;
  skipCinematics: boolean;
}

export interface GameActions {
  reveal: () => void;
  guess: (targetId: string) => Promise<boolean>;
  next: () => void;
  rematch: () => void;
  leave: () => void;
}

const RESULT_PHASES: readonly MatchPhase[] = ["ROUND_RESULT", "NEXT_ROUND", "GAME_COMPLETED"];
const SPEED_SCALE = { slow: 1.4, normal: 1, fast: 0.6 } as const;

export function fromOnline(
  room: RoomView,
  viewerId: string,
  privateRole: PrivateRoleMessage | null,
  clockOffset: number,
  stats: PlayerMatchStats[] | null,
): GameVM | null {
  const m: PublicMatchView | null = room.match;
  if (!m) return null;
  const roleOk = privateRole && privateRole.matchId === m.id && privateRole.round === m.round;
  const result =
    RESULT_PHASES.includes(m.phase) && m.lastResult?.number === m.round ? m.lastResult : null;
  return {
    mode: "online",
    matchId: m.id,
    phase: m.phase,
    phaseSeq: m.phaseSeq,
    deadline: m.phaseDeadline === null ? null : m.phaseDeadline - clockOffset,
    round: m.round,
    totalRounds: m.totalRounds,
    guessSeconds: m.guessTimeoutMs === null ? null : Math.round(m.guessTimeoutMs / 1000),
    seats: m.players.map((p) => {
      const rp = room.players.find((x) => x.id === p.id);
      return {
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isBot: rp?.isBot ?? p.isBot,
        connected: rp?.connected ?? false,
        isHost: room.hostId === p.id,
        isViewer: p.id === viewerId,
        total: m.totals[p.id] ?? 0,
        hasRevealed: m.revealedPlayerIds.includes(p.id),
      };
    }),
    viewerId,
    viewerRole: roleOk ? privateRole.role : result ? (result.assignments[viewerId] ?? null) : null,
    viewerHasRevealed: m.revealedPlayerIds.includes(viewerId),
    policeId: m.policeId ?? result?.policeId ?? null,
    result,
    history: m.history,
    totals: m.totals,
    rules: m.rules,
    standings: m.standings,
    stats,
    canAdvance: room.hostId === viewerId,
    roleLanguage: room.settings.roleLanguage,
    animationScale: SPEED_SCALE[room.settings.animationSpeed],
    skipCinematics: room.settings.skipCinematics,
  };
}

/**
 * Offline modes: the full state lives in this browser, but the view still only exposes
 * the viewer's own slip (local mode switches viewer as the device is passed around).
 */
export function fromMatchState(
  state: MatchState,
  opts: {
    mode: "bots" | "local";
    viewerId: string | null;
    roleLanguage: "bn" | "en" | "both";
    animationScale: number;
    skipCinematics: boolean;
  },
): GameVM {
  const round = currentRound(state);
  const resolved = round && RESULT_PHASES.includes(state.phase) ? toPublicRoundResult(round) : null;
  const history = state.rounds
    .map(toPublicRoundResult)
    .filter((r): r is PublicRoundResult => r !== null);
  const policePublic = state.phase === "POLICE_GUESS" || state.phase === "ROUND_RESULT";
  const viewerRole =
    round && opts.viewerId && !["STARTING", "SHUFFLING"].includes(state.phase)
      ? (round.assignments[opts.viewerId] ?? null)
      : null;
  return {
    mode: opts.mode,
    matchId: state.id,
    phase: state.phase,
    phaseSeq: state.phaseSeq,
    deadline: state.phaseDeadline,
    round: round?.number ?? 0,
    totalRounds: state.settings.totalRounds,
    guessSeconds:
      state.settings.guessTimeoutMs === null
        ? null
        : Math.round(state.settings.guessTimeoutMs / 1000),
    seats: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      isBot: p.isBot,
      connected: true,
      isHost: false,
      isViewer: p.id === opts.viewerId,
      total: state.totals[p.id] ?? 0,
      hasRevealed: round?.revealed.includes(p.id) ?? false,
    })),
    viewerId: opts.viewerId,
    viewerRole,
    viewerHasRevealed: !!(round && opts.viewerId && round.revealed.includes(opts.viewerId)),
    policeId: round && (policePublic || resolved) ? playerIdForRole(round, GUESSER_ROLE) : null,
    result: resolved,
    history,
    totals: state.totals,
    rules: state.settings.rules,
    standings:
      state.phase === "GAME_COMPLETED" ? computeStandings(state.players, state.totals) : null,
    stats: state.phase === "GAME_COMPLETED" ? computeMatchStats(state) : null,
    canAdvance: true,
    roleLanguage: opts.roleLanguage,
    animationScale: opts.animationScale,
    skipCinematics: opts.skipCinematics,
  };
}

/** Seats rotated so the viewer sits at the bottom: [bottom, left, top, right]. */
export function seatsFromViewer<T extends { id: string }>(
  seats: T[],
  viewerId: string | null,
): T[] {
  const idx = Math.max(
    0,
    seats.findIndex((s) => s.id === viewerId),
  );
  return seats.map((_, i) => seats[(idx + i) % seats.length]!);
}
