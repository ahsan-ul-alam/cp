import { describe, expect, it } from "vitest";
import {
  createCryptoRng,
  createPresetRules,
  createSeededRng,
  dealRoles,
  evaluatePointRule,
  pointsForOutcome,
  ROLE_IDS,
  scoreRound,
  shuffle,
  type RoleId,
} from "../src";
import { makePlayers } from "./helpers";

const classic = createPresetRules("classic");

describe("role distribution", () => {
  it("gives every player exactly one role and every role to exactly one player", () => {
    const rng = createCryptoRng();
    const players = makePlayers();
    for (let i = 0; i < 500; i++) {
      const assignment = dealRoles(players, rng);
      expect(Object.keys(assignment).sort()).toEqual(["a", "b", "c", "d"]);
      expect(Object.values(assignment).sort()).toEqual([...ROLE_IDS].sort());
    }
  });

  it("is roughly uniform (each player gets each role ~25% of the time)", () => {
    const rng = createCryptoRng();
    const players = makePlayers();
    const counts: Record<string, Record<RoleId, number>> = {};
    const N = 8000;
    for (const p of players) counts[p.id] = { babu: 0, police: 0, dakat: 0, chor: 0 };
    for (let i = 0; i < N; i++) {
      const a = dealRoles(players, rng);
      for (const [pid, role] of Object.entries(a)) counts[pid]![role]++;
    }
    for (const p of players) {
      for (const role of ROLE_IDS) {
        const share = counts[p.id]![role] / N;
        expect(share).toBeGreaterThan(0.21);
        expect(share).toBeLessThan(0.29);
      }
    }
  });

  it("crypto rng stays within bounds", () => {
    const rng = createCryptoRng();
    for (let i = 0; i < 1000; i++) {
      const v = rng.int(3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(3);
    }
    expect(() => rng.int(0)).toThrow();
  });

  it("shuffle does not mutate its input and is a permutation", () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffle(input, createSeededRng(7));
    expect(input).toEqual([1, 2, 3, 4, 5]);
    expect(out.slice().sort()).toEqual(input);
  });
});

describe("classic scoring", () => {
  const assignments: Record<string, RoleId> = { a: "babu", b: "police", c: "dakat", d: "chor" };

  it("correct guess → everyone gets their base points", () => {
    expect(scoreRound(assignments, "correct", classic)).toEqual({ a: 1000, b: 800, c: 500, d: 0 });
  });

  it("incorrect guess → Chor takes Police's 800, Police gets 0, others keep base", () => {
    expect(scoreRound(assignments, "incorrect", classic)).toEqual({
      a: 1000,
      b: 0,
      c: 500,
      d: 800,
    });
  });

  it("is conservative: total round points equal in both outcomes for classic", () => {
    const sum = (o: Record<string, number>) => Object.values(o).reduce((x, y) => x + y, 0);
    expect(sum(pointsForOutcome(classic, "correct"))).toBe(
      sum(pointsForOutcome(classic, "incorrect")),
    );
  });

  it("honours custom role points", () => {
    const rules = createPresetRules("classic");
    rules.roles.police.points = 600;
    rules.roles.babu.points = 2000;
    expect(scoreRound(assignments, "incorrect", rules)).toEqual({ a: 2000, b: 0, c: 500, d: 600 });
  });
});

describe("rule variants", () => {
  it("chorBonus adds Police's points to the Chor's own base", () => {
    const rules = createPresetRules("chorBonus");
    rules.roles.chor.points = 100;
    expect(pointsForOutcome(rules, "incorrect")).toMatchObject({ chor: 900, police: 0 });
  });

  it("policePenalty makes a wrong Police lose their points", () => {
    expect(pointsForOutcome(createPresetRules("policePenalty"), "incorrect")).toMatchObject({
      police: -800,
      chor: 800,
    });
  });

  it("evaluates nested sums and fixed values deterministically", () => {
    const v = evaluatePointRule(
      {
        kind: "sum",
        parts: [
          { kind: "fixed", value: 50 },
          { kind: "roleBase", role: "babu", multiplier: 0.5 },
        ],
      },
      "dakat",
      classic,
    );
    expect(v).toBe(550);
  });
});
