import { describe, expect, it } from "vitest";
import {
  createRoomPayload,
  defaultRoomSettings,
  guessPayload,
  joinRoomPayload,
  roomSettingsSchema,
  sanitizeText,
} from "../src";

describe("payload validation", () => {
  it("accepts and normalises a valid join", () => {
    const r = joinRoomPayload.safeParse({
      code: " abc234 ",
      profile: { name: "  রাজু  ", avatar: "tiger" },
    });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ code: "ABC234", profile: { name: "রাজু", avatar: "tiger" } });
  });

  it("rejects bad codes, unknown avatars and empty names", () => {
    expect(
      joinRoomPayload.safeParse({ code: "ABC10O", profile: { name: "x", avatar: "tiger" } })
        .success,
    ).toBe(false);
    expect(
      joinRoomPayload.safeParse({ code: "ABC234", profile: { name: "x", avatar: "<img>" } })
        .success,
    ).toBe(false);
    expect(
      joinRoomPayload.safeParse({ code: "ABC234", profile: { name: "‮  ", avatar: "tiger" } })
        .success,
    ).toBe(false);
    expect(
      createRoomPayload.safeParse({ profile: { name: "a".repeat(21), avatar: "tiger" } }).success,
    ).toBe(false);
  });

  it("strips control & bidi characters but keeps Bengali", () => {
    expect(sanitizeText("চোর‮পুলিশ\n\tডাকাত")).toBe("চোরপুলিশ ডাকাত");
  });

  it("rejects guess payloads with extra-long/invalid ids and missing action ids", () => {
    expect(guessPayload.safeParse({ actionId: "abcdefgh", round: 1, targetId: "p1" }).success).toBe(
      true,
    );
    expect(guessPayload.safeParse({ round: 1, targetId: "p1" }).success).toBe(false);
    expect(guessPayload.safeParse({ actionId: "abc", round: 1, targetId: "p1" }).success).toBe(
      false,
    );
    expect(guessPayload.safeParse({ actionId: "abcdefgh", round: 0, targetId: "p1" }).success).toBe(
      false,
    );
  });

  it("validates room settings & custom rules", () => {
    const s = defaultRoomSettings();
    expect(roomSettingsSchema.safeParse(s).success).toBe(true);
    expect(roomSettingsSchema.safeParse({ ...s, totalRounds: 0 }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ ...s, totalRounds: 51 }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ ...s, guessTimerSec: 5 }).success).toBe(false);
    expect(roomSettingsSchema.safeParse({ ...s, guessTimerSec: 0 }).success).toBe(true);
    const bad = structuredClone(s);
    bad.rules.roles.babu.points = 10_000_000;
    expect(roomSettingsSchema.safeParse(bad).success).toBe(false);
    const bad2 = structuredClone(s) as unknown as {
      rules: { outcomes: { correct: { babu: unknown } } };
    };
    bad2.rules.outcomes.correct.babu = { kind: "eval", code: "x" };
    expect(roomSettingsSchema.safeParse(bad2).success).toBe(false);
  });
});
