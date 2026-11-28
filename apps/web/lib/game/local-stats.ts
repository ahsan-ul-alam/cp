import type { PlayerMatchStats, RoleId, Standing } from "@chor-police/game-engine";

export interface DeviceStats {
  gamesPlayed: number;
  gamesWon: number;
  roundsPlayed: number;
  correctGuesses: number;
  incorrectGuesses: number;
  roleCounts: Record<RoleId, number>;
  highestMatchScore: number;
  totalPoints: number;
}

const KEY = "cp.deviceStats";

export function emptyStats(): DeviceStats {
  return {
    gamesPlayed: 0,
    gamesWon: 0,
    roundsPlayed: 0,
    correctGuesses: 0,
    incorrectGuesses: 0,
    roleCounts: { babu: 0, police: 0, dakat: 0, chor: 0 },
    highestMatchScore: 0,
    totalPoints: 0,
  };
}

/** Pure: fold one finished match into lifetime stats. */
export function accumulate(
  prev: DeviceStats,
  mine: PlayerMatchStats,
  standing: Standing | undefined,
): DeviceStats {
  return {
    gamesPlayed: prev.gamesPlayed + 1,
    gamesWon: prev.gamesWon + (standing?.isWinner ? 1 : 0),
    roundsPlayed: prev.roundsPlayed + mine.roundsPlayed,
    correctGuesses: prev.correctGuesses + mine.correctGuesses,
    incorrectGuesses: prev.incorrectGuesses + mine.incorrectGuesses,
    roleCounts: {
      babu: prev.roleCounts.babu + mine.roleCounts.babu,
      police: prev.roleCounts.police + mine.roleCounts.police,
      dakat: prev.roleCounts.dakat + mine.roleCounts.dakat,
      chor: prev.roleCounts.chor + mine.roleCounts.chor,
    },
    highestMatchScore: Math.max(prev.highestMatchScore, mine.total),
    totalPoints: prev.totalPoints + mine.total,
  };
}

export function loadDeviceStats(): DeviceStats {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...emptyStats(), ...(JSON.parse(raw) as Partial<DeviceStats>) } : emptyStats();
  } catch {
    return emptyStats();
  }
}

export function recordDeviceMatch(mine: PlayerMatchStats, standing: Standing | undefined): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(accumulate(loadDeviceStats(), mine, standing)));
  } catch {
    /* storage unavailable */
  }
}
