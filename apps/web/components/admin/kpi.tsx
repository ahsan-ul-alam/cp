"use client";

import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Skeleton } from "./ui";

/**
 * Metric definitions — the single source for how each number is calculated. Shown on every KPI
 * card (info tooltip) and on the Analytics "Definitions" panel.
 */
export const DEFINITIONS = {
  onlinePlayers:
    "Unique guest identities with at least one live game socket right now, de-duplicated across realtime instances. Several tabs from one browser count once.",
  sockets: "Live game Socket.IO connections (tabs/devices). One player can hold several; this is not a player count.",
  activeRooms: "Rooms currently open on any realtime instance (lobby, in game, or showing final results).",
  playersInMatches: "Unique human guests seated in a room whose match is in progress. Bots are excluded.",
  gamesToday:
    "Matches started today (dashboard time zone) in all modes: online (observed by the server) plus bot and local matches (reported by browser telemetry — may undercount).",
  completed: "Of the matches started in the period, those that reached the final results.",
  abandoned:
    "Of the matches started in the period, those that ended early: every human left, an admin closed the room, the server shut down, or the match went stale.",
  newPlayers: "Guest identities first issued in the period. A person who clears storage or changes device gets a new identity.",
  returning: "Guest identities active in the period that were first issued before it.",
  activePlayers: "Guest identities with a multiplayer session (live socket) overlapping the period.",
  avgDuration: "Mean time from start to final results of completed matches started in the period.",
  avgConcurrent:
    "Mean of per-minute samples of online players (summed across instances). Minutes when no instance was running are not sampled.",
  totalGuests: "All guest identities ever issued. Pseudonymous — not verified individuals.",
  registered: "Registered accounts are not implemented yet; the game is guest-only.",
  rounds: "Rounds resolved: online rounds stored by the server plus rounds reported by bot/local telemetry.",
  dau: "Unique guest identities with a multiplayer session in the 24 h / 7 days / 30 days ending at the end of the period (or now).",
  matchesPerPlayer: "Human seats in online matches started in the period ÷ unique human participants.",
  roundsPerMatch: "Mean rounds actually resolved in completed matches.",
  retention:
    "Cohort = identities first seen in the period. Day N = share with a multiplayer session in the 24 h window starting N days after their first local day. Members whose window hasn't ended are excluded.",
  offlineBrowsers:
    "Distinct anonymous browser analytics ids that reported bot or local matches. Not linked to guest identities.",
} as const;

export function KpiCard({
  label,
  value,
  sub,
  definition,
  loading,
  live,
  testId,
  muted,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  definition?: string;
  loading?: boolean;
  live?: boolean;
  testId?: string;
  muted?: boolean;
}) {
  return (
    <div
      className="flex min-w-0 flex-col gap-1 rounded-lg border border-(--a-border) bg-(--a-surface) p-4 shadow-(--a-shadow)"
      data-testid={testId}
    >
      <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-(--a-text-2)">
        {live && <span aria-label="live" className="admin-pulse size-1.5 rounded-full bg-(--a-good)" />}
        <span className="truncate">{label}</span>
        {definition && (
          <span title={definition} className="ml-auto cursor-help text-(--a-text-3)" aria-label={`How this is calculated: ${definition}`} role="img">
            <Info className="size-3.5" aria-hidden />
          </span>
        )}
      </div>
      {loading ? (
        <Skeleton className="mt-1 h-7 w-20" />
      ) : (
        <div className={cn("text-[26px] leading-tight font-semibold tracking-tight", muted ? "text-(--a-text-3)" : "text-(--a-text)")} data-value>
          {value}
        </div>
      )}
      {sub && <div className="text-[12px] text-(--a-text-3)">{sub}</div>}
    </div>
  );
}

export function KpiGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4", className)}>{children}</div>;
}
