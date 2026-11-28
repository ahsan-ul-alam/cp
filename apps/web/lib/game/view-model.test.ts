import { describe, expect, it } from "vitest";
import {
  advance,
  createMatch,
  createPresetRules,
  createSeededRng,
  DEFAULT_TIMINGS,
  revealRole,
} from "@chor-police/game-engine";
import { defaultRoomSettings, type RoomView } from "@chor-police/shared";
import { accumulate, emptyStats } from "./local-stats";
import { fromMatchState, fromOnline, seatsFromViewer } from "./view-model";

const ctx = { now: 0, rng: createSeededRng(1), timings: DEFAULT_TIMINGS };
const players = ["a", "b", "c", "d"].map((id) => ({ id, name: id, avatar: "tiger", isBot: false }));

function stateAt(phase: string) {
  let s = createMatch(
    {
      id: "m",
      players,
      settings: { totalRounds: 2, guessTimeoutMs: null, rules: createPresetRules() },
    },
    ctx,
  );
  while (s.phase !== phase) {
    if (s.phase === "SECRET_ROLE_REVEAL") {
      for (const p of players) s = revealRole(s, p.id, ctx).state;
      continue;
    }
    s = advance(s, ctx).state;
  }
  return s;
}

describe("offline view model", () => {
  const opts = {
    mode: "local" as const,
    roleLanguage: "both" as const,
    animationScale: 1,
    skipCinematics: false,
  };

  it("exposes only the current viewer's slip before the result", () => {
    const s = stateAt("SECRET_ROLE_REVEAL");
    const vm = fromMatchState(s, { ...opts, viewerId: "b" });
    expect(vm.viewerRole).toBe(s.rounds[0]!.assignments.b);
    expect(vm.result).toBeNull();
    expect(vm.policeId).toBeNull();
    expect(fromMatchState(s, { ...opts, viewerId: null }).viewerRole).toBeNull();
    expect(fromMatchState(stateAt("SHUFFLING"), { ...opts, viewerId: "b" }).viewerRole).toBeNull();
  });

  it("reveals the police during the guess", () => {
    const s = stateAt("POLICE_GUESS");
    const vm = fromMatchState(s, { ...opts, viewerId: null });
    const police = Object.entries(s.rounds[0]!.assignments).find(([, r]) => r === "police")![0];
    expect(vm.policeId).toBe(police);
  });
});

describe("online view model", () => {
  it("ignores a private role from a stale round and corrects clock skew", () => {
    const s = stateAt("SECRET_ROLE_REVEAL");
    const room: RoomView = {
      code: "ABCDEF",
      status: "in-game",
      phase: s.phase,
      hostId: "a",
      players: players.map((p, i) => ({
        ...p,
        seat: i,
        isHost: i === 0,
        isReady: true,
        connected: true,
      })),
      settings: defaultRoomSettings(),
      match: {
        id: "m",
        phase: s.phase,
        phaseSeq: s.phaseSeq,
        phaseDeadline: 10_000,
        serverNow: 0,
        round: 1,
        totalRounds: 2,
        guessTimeoutMs: null,
        players,
        totals: s.totals,
        revealedPlayerIds: [],
        policeId: null,
        lastResult: null,
        history: [],
        rules: createPresetRules(),
        standings: null,
      },
      serverNow: 0,
    };
    const vm = fromOnline(room, "a", { matchId: "m", round: 0, role: "babu" }, 2000, null)!;
    expect(vm.viewerRole).toBeNull();
    expect(vm.deadline).toBe(8000);
    expect(
      fromOnline(room, "a", { matchId: "m", round: 1, role: "chor" }, 0, null)!.viewerRole,
    ).toBe("chor");
  });

  it("rotates seats so the viewer is first", () => {
    expect(seatsFromViewer(players, "c").map((p) => p.id)).toEqual(["c", "d", "a", "b"]);
  });
});

describe("device stats", () => {
  it("accumulates wins, roles and best score", () => {
    const s = accumulate(
      emptyStats(),
      {
        playerId: "me",
        roundsPlayed: 5,
        roleCounts: { babu: 1, police: 2, dakat: 1, chor: 1 },
        correctGuesses: 1,
        incorrectGuesses: 1,
        escapes: 1,
        bestRound: 1000,
        total: 3600,
      },
      { playerId: "me", total: 3600, rank: 1, isWinner: true },
    );
    expect(s).toMatchObject({
      gamesPlayed: 1,
      gamesWon: 1,
      roundsPlayed: 5,
      highestMatchScore: 3600,
      totalPoints: 3600,
    });
    expect(s.roleCounts.police).toBe(2);
  });
});
