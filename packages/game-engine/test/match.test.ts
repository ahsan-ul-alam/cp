import { describe, expect, it } from "vitest";
import {
  advance,
  chooseSuspect,
  computeMatchStats,
  computeStandings,
  createMatch,
  createPresetRules,
  createSeededRng,
  currentRound,
  DEFAULT_TIMINGS,
  MatchController,
  playerIdForRole,
  privateRoleFor,
  revealRole,
  submitGuess,
  toPublicView,
  type EngineContext,
  type MatchEvent,
  type MatchState,
} from "../src";
import { FakeClock, makePlayers } from "./helpers";

function ctx(now = 0, seed = 42): EngineContext {
  return { now, rng: createSeededRng(seed), timings: DEFAULT_TIMINGS };
}

function newMatch(totalRounds = 3): MatchState {
  return createMatch(
    {
      id: "m1",
      players: makePlayers(),
      settings: { totalRounds, guessTimeoutMs: 30000, rules: createPresetRules() },
    },
    ctx(),
  );
}

/** Drive a match to the POLICE_GUESS phase with everyone revealing. */
function toGuess(state: MatchState): MatchState {
  const c = ctx(10);
  let s = state;
  while (s.phase !== "SECRET_ROLE_REVEAL") {
    const r = advance(s, c);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  for (const p of s.players) {
    const r = revealRole(s, p.id, c);
    if (!r.ok) throw new Error(r.error);
    s = r.state;
  }
  expect(s.phase).toBe("POLICE_GUESS");
  return s;
}

describe("match state machine", () => {
  it("walks through the phases in order", () => {
    let s = newMatch();
    expect(s.phase).toBe("STARTING");
    const seen: string[] = [s.phase];
    s = advance(s, ctx()).state;
    seen.push(s.phase);
    s = advance(s, ctx()).state;
    seen.push(s.phase);
    s = advance(s, ctx()).state;
    seen.push(s.phase);
    expect(seen).toEqual(["STARTING", "SHUFFLING", "ROLE_DISTRIBUTION", "SECRET_ROLE_REVEAL"]);
  });

  it("only the Police may guess, only once, only in POLICE_GUESS", () => {
    let s = newMatch();
    const early = submitGuess(s, "a", "b", ctx());
    expect(early.ok).toBe(false);
    s = toGuess(s);
    const round = currentRound(s)!;
    const police = playerIdForRole(round, "police")!;
    const chor = playerIdForRole(round, "chor")!;
    const notPolice = s.players.find((p) => p.id !== police)!.id;

    const r1 = submitGuess(s, notPolice, chor, ctx());
    expect(r1).toMatchObject({ ok: false, error: "NOT_POLICE" });
    expect(submitGuess(s, police, police, ctx())).toMatchObject({
      ok: false,
      error: "INVALID_TARGET",
    });
    expect(submitGuess(s, police, "zzz", ctx())).toMatchObject({
      ok: false,
      error: "INVALID_TARGET",
    });
    expect(submitGuess(s, "stranger", chor, ctx())).toMatchObject({
      ok: false,
      error: "NOT_A_PLAYER",
    });
    expect(submitGuess(s, police, chor, ctx(), 99)).toMatchObject({
      ok: false,
      error: "STALE_ROUND",
    });

    const good = submitGuess(s, police, chor, ctx());
    expect(good.ok).toBe(true);
    s = good.state;
    expect(s.phase).toBe("ROUND_RESULT");
    expect(currentRound(s)!.guess).toMatchObject({ correct: true, targetId: chor });
    // Second (racing) submission is rejected and does not change scores.
    const again = submitGuess(s, police, chor, ctx());
    expect(again).toMatchObject({ ok: false, error: "ALREADY_GUESSED" });
    expect(again.state.totals).toEqual(s.totals);
  });

  it("scores a wrong guess and accumulates totals across rounds", () => {
    let s = toGuess(newMatch(2));
    let round = currentRound(s)!;
    let police = playerIdForRole(round, "police")!;
    const wrong = Object.keys(round.assignments).find(
      (id) => id !== police && round.assignments[id] !== "chor",
    )!;
    s = submitGuess(s, police, wrong, ctx()).state;
    const r1 = currentRound(s)!;
    expect(r1.outcome).toBe("incorrect");
    expect(r1.points![police]).toBe(0);
    expect(r1.points![playerIdForRole(r1, "chor")!]).toBe(800);
    const totalsAfter1 = { ...s.totals };

    s = advance(s, ctx()).state;
    expect(s.phase).toBe("NEXT_ROUND");
    s = toGuess(s);
    round = currentRound(s)!;
    expect(round.number).toBe(2);
    police = playerIdForRole(round, "police")!;
    s = submitGuess(s, police, playerIdForRole(round, "chor")!, ctx()).state;
    for (const p of s.players) {
      expect(s.totals[p.id]).toBe(totalsAfter1[p.id]! + currentRound(s)!.points![p.id]!);
    }
    // Round limit reached → completed.
    s = advance(s, ctx()).state;
    expect(s.phase).toBe("GAME_COMPLETED");
    expect(advance(s, ctx()).changed).toBe(false);
    const sum = Object.values(s.totals).reduce((a, b) => a + b, 0);
    expect(sum).toBe(2 * 2300);
  });

  it("guess timeout counts as an escaped Chor", () => {
    const s = toGuess(newMatch());
    const res = advance(s, ctx());
    const round = currentRound(res.state)!;
    expect(round.guess).toMatchObject({ timedOut: true, targetId: null, correct: false });
    expect(round.outcome).toBe("incorrect");
  });

  it("stale timer triggers are ignored (idempotent advance)", () => {
    const s = newMatch();
    const r = advance(s, ctx(), s.phaseSeq + 5);
    expect(r.changed).toBe(false);
    expect(r.state).toBe(s);
  });

  it("reveal is idempotent and restricted to match players", () => {
    let s = newMatch();
    while (s.phase !== "SECRET_ROLE_REVEAL") s = advance(s, ctx()).state;
    s = revealRole(s, "a", ctx()).state;
    const again = revealRole(s, "a", ctx());
    expect(again).toMatchObject({ ok: true, changed: false });
    expect(revealRole(s, "x", ctx())).toMatchObject({ ok: false, error: "NOT_A_PLAYER" });
  });

  it("rejects malformed matches", () => {
    expect(() =>
      createMatch(
        {
          id: "x",
          players: makePlayers().slice(0, 3),
          settings: { totalRounds: 1, guessTimeoutMs: null, rules: createPresetRules() },
        },
        ctx(),
      ),
    ).toThrow();
    const dup = makePlayers();
    dup[1] = { ...dup[0]! };
    expect(() =>
      createMatch(
        {
          id: "x",
          players: dup,
          settings: { totalRounds: 1, guessTimeoutMs: null, rules: createPresetRules() },
        },
        ctx(),
      ),
    ).toThrow();
  });
});

describe("public view & privacy", () => {
  it("never includes the current round's roles before the result", () => {
    let s = newMatch();
    for (let i = 0; i < 3; i++) {
      const view = toPublicView(s, 0);
      const json = JSON.stringify(view);
      expect(view.lastResult).toBeNull();
      expect(json).not.toMatch(/"(babu|dakat|chor)"\s*[,}]/);
      s = advance(s, ctx()).state;
    }
    s = toGuess(newMatch());
    const view = toPublicView(s, 0);
    // Police is public during the guess, nobody else.
    expect(view.policeId).toBe(playerIdForRole(currentRound(s)!, "police"));
    expect(JSON.stringify(view)).not.toContain('"assignments"');
  });

  it("private role is only that player's own slip and only after shuffling", () => {
    let s = newMatch();
    expect(privateRoleFor(s, "a")).toBeNull();
    s = advance(s, ctx()).state; // SHUFFLING
    expect(privateRoleFor(s, "a")).toBeNull();
    s = advance(s, ctx()).state; // ROLE_DISTRIBUTION
    const mine = privateRoleFor(s, "a")!;
    expect(mine.role).toBe(currentRound(s)!.assignments.a);
    expect(privateRoleFor(s, "nobody")).toBeNull();
  });
});

describe("standings", () => {
  it("ranks by total with shared ranks for ties", () => {
    const st = computeStandings([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], {
      a: 1800,
      b: 2600,
      c: 2600,
      d: 500,
    });
    expect(st.map((s) => [s.playerId, s.rank, s.isWinner])).toEqual([
      ["b", 1, true],
      ["c", 1, true],
      ["a", 3, false],
      ["d", 4, false],
    ]);
  });

  it("all-zero match is a 4-way tie", () => {
    const st = computeStandings([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], {});
    expect(st.every((s) => s.isWinner && s.rank === 1)).toBe(true);
  });

  it("computes match statistics", () => {
    let s = toGuess(newMatch(1));
    const round = currentRound(s)!;
    const police = playerIdForRole(round, "police")!;
    s = submitGuess(s, police, playerIdForRole(round, "chor")!, ctx()).state;
    const stats = computeMatchStats(s);
    const ps = stats.find((x) => x.playerId === police)!;
    expect(ps.correctGuesses).toBe(1);
    expect(ps.roleCounts.police).toBe(1);
    expect(stats.reduce((a, x) => a + x.roundsPlayed, 0)).toBe(4);
  });
});

describe("bots", () => {
  it("choose only among other players and never receive secret data", () => {
    const rng = createSeededRng(1);
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const pick = chooseSuspect(
        { selfId: "a", candidateIds: ["a", "b", "c", "d"], history: [] },
        "medium",
        rng,
      );
      expect(pick).not.toBe("a");
      seen.add(pick);
    }
    expect([...seen].sort()).toEqual(["b", "c", "d"]);
  });

  it("an all-bot match plays to completion through the controller", () => {
    const clock = new FakeClock();
    const events: MatchEvent[] = [];
    const ctl = new MatchController({
      id: "bots",
      players: makePlayers(true),
      settings: { totalRounds: 5, guessTimeoutMs: 20000, rules: createPresetRules() },
      rng: createSeededRng(3),
      botRng: createSeededRng(4),
      now: () => clock.now,
      scheduler: clock,
      onEvent: (e) => events.push(e),
    });
    ctl.start();
    clock.advance(10 * 60_000);
    const s = ctl.getState();
    expect(s.phase).toBe("GAME_COMPLETED");
    expect(s.rounds).toHaveLength(5);
    expect(s.rounds.every((r) => r.guess && !r.guess.timedOut)).toBe(true);
    expect(events.filter((e) => e.type === "round-result")).toHaveLength(5);
    expect(events.filter((e) => e.type === "completed")).toHaveLength(1);
    const sum = Object.values(s.totals).reduce((a, b) => a + b, 0);
    expect(sum).toBe(5 * 2300);
    expect(clock.pending).toBe(0);
    ctl.dispose();
  });

  it("bot Police accuracy is ~1/3 (no cheating)", () => {
    const clock = new FakeClock();
    let correct = 0;
    let total = 0;
    const ctl = new MatchController({
      id: "acc",
      players: makePlayers(true),
      settings: { totalRounds: 600, guessTimeoutMs: 20000, rules: createPresetRules() },
      rng: createSeededRng(11),
      botRng: createSeededRng(12),
      now: () => clock.now,
      scheduler: clock,
      onEvent: (e) => {
        if (e.type === "round-result") {
          total++;
          if (e.result.correct) correct++;
        }
      },
    });
    ctl.start();
    clock.advance(600 * 60_000);
    expect(total).toBe(600);
    expect(correct / total).toBeGreaterThan(0.26);
    expect(correct / total).toBeLessThan(0.41);
  });

  it("controller waits for an explicit next round when resultAuto is null, and pause freezes timers", () => {
    const clock = new FakeClock();
    const ctl = new MatchController({
      id: "manual",
      players: makePlayers(true),
      settings: { totalRounds: 2, guessTimeoutMs: null, rules: createPresetRules() },
      timings: { resultAuto: null },
      rng: createSeededRng(5),
      now: () => clock.now,
      scheduler: clock,
    });
    ctl.start();
    clock.advance(60_000);
    expect(ctl.getState().phase).toBe("ROUND_RESULT");
    expect(ctl.nextRound(2)).toMatchObject({ ok: false, error: "STALE_ROUND" });
    ctl.setPaused(true);
    expect(ctl.nextRound(1).ok).toBe(true);
    clock.advance(60_000);
    expect(ctl.getState().phase).toBe("NEXT_ROUND");
    ctl.setPaused(false);
    clock.advance(60_000);
    expect(ctl.getState().phase).toBe("ROUND_RESULT");
    expect(ctl.getState().rounds).toHaveLength(2);
  });

  it("replaceWithBot lets a bot finish an abandoned human's turn", () => {
    const clock = new FakeClock();
    const players = makePlayers(false);
    const ctl = new MatchController({
      id: "takeover",
      players,
      settings: { totalRounds: 1, guessTimeoutMs: null, rules: createPresetRules() },
      timings: { revealTimeout: null },
      rng: createSeededRng(9),
      now: () => clock.now,
      scheduler: clock,
    });
    ctl.start();
    clock.advance(30_000);
    expect(ctl.getState().phase).toBe("SECRET_ROLE_REVEAL");
    for (const p of players) ctl.replaceWithBot(p.id, "hard");
    clock.advance(60_000);
    expect(["ROUND_RESULT", "GAME_COMPLETED"]).toContain(ctl.getState().phase);
  });
});
