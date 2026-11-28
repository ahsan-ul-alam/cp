import { GUESSER_ROLE, ROLE_IDS, type RoleId } from "./roles";
import type { MatchPlayer, MatchState } from "./match";

export interface Standing {
  playerId: string;
  total: number;
  /** 1-based competition rank: tied scores share a rank ("1, 1, 3, 4"). */
  rank: number;
  isWinner: boolean;
}

/** Sort by total desc; ties share a rank and all top scorers are winners. Stable by seat order. */
export function computeStandings(
  players: readonly Pick<MatchPlayer, "id">[],
  totals: Readonly<Record<string, number>>,
): Standing[] {
  const rows = players.map((p, seat) => ({ playerId: p.id, total: totals[p.id] ?? 0, seat }));
  rows.sort((a, b) => b.total - a.total || a.seat - b.seat);
  const top = rows[0]?.total ?? 0;
  let lastTotal: number | null = null;
  let lastRank = 0;
  return rows.map((row, i) => {
    const rank = lastTotal === row.total ? lastRank : i + 1;
    lastTotal = row.total;
    lastRank = rank;
    return {
      playerId: row.playerId,
      total: row.total,
      rank,
      isWinner: rows.length > 0 && row.total === top,
    };
  });
}

export function winnersOf(state: MatchState): string[] {
  return computeStandings(state.players, state.totals)
    .filter((s) => s.isWinner)
    .map((s) => s.playerId);
}

export interface PlayerMatchStats {
  playerId: string;
  roundsPlayed: number;
  roleCounts: Record<RoleId, number>;
  correctGuesses: number;
  incorrectGuesses: number;
  /** Times this player was the Chor and escaped. */
  escapes: number;
  /** Best single-round score. */
  bestRound: number;
  total: number;
}

/** Per-player statistics for a (possibly partial) match. Only finished rounds count. */
export function computeMatchStats(state: MatchState): PlayerMatchStats[] {
  return state.players.map((p) => {
    const roleCounts = Object.fromEntries(ROLE_IDS.map((r) => [r, 0])) as Record<RoleId, number>;
    let correctGuesses = 0;
    let incorrectGuesses = 0;
    let escapes = 0;
    let bestRound = 0;
    let roundsPlayed = 0;
    for (const round of state.rounds) {
      if (!round.guess || !round.points) continue;
      const role = round.assignments[p.id];
      if (!role) continue;
      roundsPlayed++;
      roleCounts[role]++;
      const pts = round.points[p.id] ?? 0;
      if (pts > bestRound) bestRound = pts;
      if (role === GUESSER_ROLE) {
        if (round.guess.correct) correctGuesses++;
        else incorrectGuesses++;
      }
      if (role === "chor" && !round.guess.correct) escapes++;
    }
    return {
      playerId: p.id,
      roundsPlayed,
      roleCounts,
      correctGuesses,
      incorrectGuesses,
      escapes,
      bestRound,
      total: state.totals[p.id] ?? 0,
    };
  });
}
