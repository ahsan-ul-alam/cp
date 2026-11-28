import { describe, expect, it } from "vitest";
import {
  ADMIN_ROLES,
  hasPermission,
  PERMISSIONS,
  ROLE_RANK,
  telemetryEventSchema,
  topicPermission,
} from "../src";

describe("role-based permissions", () => {
  it("is cumulative from Analyst to Super Admin", () => {
    const ordered = [...ADMIN_ROLES].sort((a, b) => ROLE_RANK[a] - ROLE_RANK[b]);
    for (let i = 1; i < ordered.length; i++)
      for (const p of PERMISSIONS)
        if (hasPermission(ordered[i - 1], p)) expect(hasPermission(ordered[i], p), `${ordered[i]} ⊇ ${ordered[i - 1]} for ${p}`).toBe(true);
  });

  it("keeps the analyst read-only", () => {
    for (const p of ["rooms:close", "rooms:close-abandoned", "players:moderate", "players:disable", "admins:manage", "audit:view", "system:errors"] as const)
      expect(hasPermission("ANALYST", p)).toBe(false);
    expect(hasPermission("ANALYST", "analytics:view")).toBe(true);
  });

  it("separates moderator, admin and super admin powers", () => {
    expect(hasPermission("MODERATOR", "players:moderate")).toBe(true);
    expect(hasPermission("MODERATOR", "rooms:close-abandoned")).toBe(true);
    expect(hasPermission("MODERATOR", "rooms:close")).toBe(false);
    expect(hasPermission("MODERATOR", "players:disable")).toBe(false);
    expect(hasPermission("ADMIN", "players:disable")).toBe(true);
    expect(hasPermission("ADMIN", "admins:manage")).toBe(false);
    expect(hasPermission("SUPER_ADMIN", "admins:manage")).toBe(true);
    expect(hasPermission(null, "dashboard:view")).toBe(false);
  });

  it("maps socket topics to permissions and rejects unknown topics", () => {
    expect(topicPermission("overview")).toBe("dashboard:view");
    expect(topicPermission("room:ABCDEF")).toBe("rooms:view");
    expect(topicPermission("errors")).toBe("system:errors");
    expect(topicPermission("room:not-a-code")).toBeNull();
    expect(topicPermission("player:ABC:secret")).toBeNull();
  });
});

describe("telemetry schema", () => {
  const base = {
    id: "evt_0123456789abcdef",
    type: "match_completed",
    mode: "bots",
    matchKey: "mk_0123456789abcdef",
    occurredAt: 1_700_000_000_000,
    totalRounds: 5,
    roundsPlayed: 5,
    durationMs: 300_000,
    humanPlayers: 1,
    botPlayers: 3,
    botDifficulty: "hard",
  };

  it("accepts a well-formed event", () => {
    expect(telemetryEventSchema.safeParse(base).success).toBe(true);
  });

  it("rejects any extra field (e.g. roles, names, scores)", () => {
    expect(telemetryEventSchema.safeParse({ ...base, roles: { p1: "chor" } }).success).toBe(false);
    expect(telemetryEventSchema.safeParse({ ...base, names: ["Asha"] }).success).toBe(false);
    expect(telemetryEventSchema.safeParse({ ...base, score: 900 }).success).toBe(false);
  });

  it("never lets bots be reported as humans", () => {
    expect(telemetryEventSchema.safeParse({ ...base, humanPlayers: 4, botPlayers: 0 }).success).toBe(false);
    expect(telemetryEventSchema.safeParse({ ...base, humanPlayers: 2, botPlayers: 3 }).success).toBe(false);
    expect(telemetryEventSchema.safeParse({ ...base, mode: "local", humanPlayers: 4, botPlayers: 0, botDifficulty: undefined }).success).toBe(true);
    expect(telemetryEventSchema.safeParse({ ...base, mode: "local", humanPlayers: 3, botPlayers: 1, botDifficulty: undefined }).success).toBe(false);
  });

  it("requires round counts and duration on end events", () => {
    const { roundsPlayed: _r, ...noRounds } = base;
    void _r;
    expect(telemetryEventSchema.safeParse(noRounds).success).toBe(false);
    expect(telemetryEventSchema.safeParse({ ...base, roundsPlayed: 6 }).success).toBe(false);
  });
});
