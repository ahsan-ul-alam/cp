"use client";

import { useEffect, useRef } from "react";
import {
  TELEMETRY_MAX_AGE_MS,
  TELEMETRY_MAX_BATCH,
  type TelemetryEvent,
  type TelemetryIngestResult,
  type TelemetryMode,
} from "@chor-police/shared";

/**
 * Anonymous match telemetry for the browser-only modes (bots, local pass-and-play).
 *
 *  - Sends only: mode, start/complete/abandon, round counts, duration, seat counts, bot difficulty.
 *    Never names, avatars, roles, guesses or scores; never the guest identity.
 *  - Events are queued in localStorage first, so matches played offline are delivered later.
 *    Each event has a random id; the server ignores ids it has already stored.
 *  - Respects Do-Not-Track and Global Privacy Control (nothing is recorded or sent).
 *  - Failures never affect the game. Blocked or never-delivered events mean undercounting.
 */

const QUEUE_KEY = "cp.analytics.queue";
const BROWSER_KEY = "cp.analytics.bid";
const MAX_QUEUE = 200;
const ENDPOINT = "/api/analytics/events";

function randomId(bytes = 16): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function telemetryAllowed(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.globalPrivacyControl === true) return false;
  if (nav.doNotTrack === "1") return false;
  return true;
}

function browserId(): string {
  try {
    let id = localStorage.getItem(BROWSER_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
      id = randomId(16);
      localStorage.setItem(BROWSER_KEY, id);
    }
    return id;
  } catch {
    return randomId(16); // storage blocked: a per-page id (counts may inflate slightly)
  }
}

function readQueue(): TelemetryEvent[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const list = raw ? (JSON.parse(raw) as TelemetryEvent[]) : [];
    const cutoff = Date.now() - TELEMETRY_MAX_AGE_MS + 60_000;
    return Array.isArray(list) ? list.filter((e) => e && typeof e.id === "string" && e.occurredAt > cutoff) : [];
  } catch {
    return [];
  }
}

function writeQueue(list: TelemetryEvent[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-MAX_QUEUE)));
  } catch {
    /* storage full/blocked: drop silently */
  }
}

let flushing = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export async function flushTelemetry(): Promise<void> {
  if (flushing || !telemetryAllowed() || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
  const queue = readQueue();
  if (queue.length === 0) return;
  flushing = true;
  try {
    const batch = queue.slice(0, TELEMETRY_MAX_BATCH);
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ browserId: browserId(), events: batch }),
      keepalive: true,
      credentials: "same-origin",
    });
    if (res.ok) {
      const result = (await res.json()) as TelemetryIngestResult;
      const settled = new Set(result.settledIds);
      writeQueue(readQueue().filter((e) => !settled.has(e.id)));
    } else if (res.status === 400 || res.status === 413) {
      // The batch itself is unacceptable; drop it rather than retrying forever.
      const sent = new Set(batch.map((e) => e.id));
      writeQueue(readQueue().filter((e) => !sent.has(e.id)));
    }
    // 403/429/5xx: keep everything and retry later.
  } catch {
    /* offline / blocked: retry later */
  } finally {
    flushing = false;
  }
}

function scheduleFlush(delay = 1500): void {
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => void flushTelemetry(), delay);
}

function enqueue(e: TelemetryEvent): void {
  if (!telemetryAllowed()) return;
  writeQueue([...readQueue(), e]);
  // End events go out immediately: the player often closes the tab right after the results.
  scheduleFlush(e.type === "match_started" ? 1500 : 0);
}

let listenersInstalled = false;
function installListeners(): void {
  if (listenersInstalled || typeof window === "undefined") return;
  listenersInstalled = true;
  window.addEventListener("online", () => scheduleFlush(500));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void flushTelemetry();
  });
  scheduleFlush(3000); // deliver anything left from earlier (offline) sessions
}

/** Rounds whose result has been resolved in an engine match state. */
export function resolvedRounds(state: { rounds: { outcome: unknown }[] } | null | undefined): number {
  return state ? state.rounds.filter((r) => r.outcome !== null && r.outcome !== undefined).length : 0;
}

export interface OfflineMatchInfo {
  totalRounds: number;
  humanPlayers: number;
  botPlayers: number;
  botDifficulty?: "easy" | "medium" | "hard";
}

interface ActiveMatch extends OfflineMatchInfo {
  key: string;
  startedAt: number;
}

/**
 * Lifecycle tracking for one browser-only game screen. Ends an unfinished match as abandoned on
 * leave, unmount or page hide. `roundsPlayed()` must return the number of resolved rounds.
 */
export function useOfflineTelemetry(mode: TelemetryMode, roundsPlayed: () => number) {
  const active = useRef<ActiveMatch | null>(null);
  const rounds = useRef(roundsPlayed);
  useEffect(() => {
    rounds.current = roundsPlayed;
  });

  const event = (m: ActiveMatch, type: TelemetryEvent["type"], extra: Partial<TelemetryEvent> = {}): TelemetryEvent => ({
    id: randomId(16),
    type,
    mode,
    matchKey: m.key,
    occurredAt: Date.now(),
    totalRounds: m.totalRounds,
    humanPlayers: m.humanPlayers,
    botPlayers: m.botPlayers,
    ...(m.botDifficulty ? { botDifficulty: m.botDifficulty } : {}),
    ...extra,
  });

  const finish = (type: "match_completed" | "match_abandoned") => {
    const m = active.current;
    if (!m) return;
    active.current = null;
    const played = Math.min(m.totalRounds, Math.max(0, rounds.current()));
    enqueue(event(m, type, { roundsPlayed: played, durationMs: Math.min(Date.now() - m.startedAt, 12 * 3_600_000) }));
  };

  useEffect(() => {
    installListeners();
    const onHide = () => {
      if (active.current) {
        finish("match_abandoned");
        void flushTelemetry();
      }
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      finish("match_abandoned");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    started(info: OfflineMatchInfo) {
      try {
        finish("match_abandoned");
        const m: ActiveMatch = { ...info, key: randomId(16), startedAt: Date.now() };
        active.current = m;
        enqueue(event(m, "match_started"));
      } catch {
        /* telemetry must never break the game */
      }
    },
    completed() {
      try {
        finish("match_completed");
      } catch {
        /* ignore */
      }
    },
    abandoned() {
      try {
        finish("match_abandoned");
      } catch {
        /* ignore */
      }
    },
  };
}
