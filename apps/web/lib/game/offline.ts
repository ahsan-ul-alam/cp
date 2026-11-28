"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  createPresetRules,
  MatchController,
  type MatchEvent,
  type MatchPlayer,
  type MatchState,
  type PhaseTimings,
  type ScoringRules,
} from "@chor-police/game-engine";
import type { AnimationSpeed } from "@chor-police/shared";

export interface OfflineConfig {
  players: MatchPlayer[];
  totalRounds: number;
  guessTimerSec: number;
  rules?: ScoringRules;
  animationSpeed: AnimationSpeed;
  skipCinematics: boolean;
  /** Pass-and-play: wait for every human explicitly (no reveal timeout). */
  waitForAll: boolean;
}

const SPEED = { slow: 1.4, normal: 1, fast: 0.6 } as const;

export function offlineTimings(
  cfg: Pick<OfflineConfig, "animationSpeed" | "skipCinematics">,
): Partial<PhaseTimings> {
  if (cfg.skipCinematics) {
    return {
      starting: 400,
      shuffling: 600,
      distribution: 350,
      nextRound: 250,
      revealTimeout: null,
      resultAuto: null,
    };
  }
  const m = SPEED[cfg.animationSpeed];
  return {
    starting: 1500 * m,
    shuffling: 3200 * m,
    distribution: 1400 * m,
    nextRound: 700,
    revealTimeout: null,
    resultAuto: null,
  };
}

type Listener = () => void;

/** Small external store around a MatchController so React can subscribe to it. */
class OfflineMatch {
  private controller: MatchController | null = null;
  private listeners = new Set<Listener>();
  private eventListeners = new Set<(e: MatchEvent) => void>();
  private snapshot: MatchState | null = null;

  start(cfg: OfflineConfig): void {
    this.controller?.dispose();
    this.controller = new MatchController({
      id: `offline-${Date.now().toString(36)}`,
      players: cfg.players,
      settings: {
        totalRounds: cfg.totalRounds,
        guessTimeoutMs: cfg.guessTimerSec > 0 ? cfg.guessTimerSec * 1000 : null,
        rules: cfg.rules ?? createPresetRules("classic"),
      },
      timings: offlineTimings(cfg),
      onEvent: (e, state) => {
        this.snapshot = state;
        for (const l of this.eventListeners) l(e);
        this.notify();
      },
    });
    this.snapshot = this.controller.getState();
    this.controller.start();
    this.notify();
  }

  get ctl(): MatchController | null {
    return this.controller;
  }

  refresh(): void {
    if (this.controller) this.snapshot = this.controller.getState();
    this.notify();
  }

  stop(): void {
    this.controller?.dispose();
    this.controller = null;
    this.snapshot = null;
    this.notify();
  }

  subscribe = (l: Listener) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  onEvent(l: (e: MatchEvent) => void): () => void {
    this.eventListeners.add(l);
    return () => this.eventListeners.delete(l);
  }

  getSnapshot = () => this.snapshot;

  private notify(): void {
    for (const l of this.listeners) l();
  }
}

export function useOfflineMatch(onEvent?: (e: MatchEvent, state: MatchState) => void) {
  const [match] = useState(() => new OfflineMatch());
  const state = useSyncExternalStore(match.subscribe, match.getSnapshot, () => null);
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });

  useEffect(() => {
    const off = match.onEvent((e) => {
      const s = match.getSnapshot();
      if (s) handler.current?.(e, s);
    });
    return () => {
      off();
      match.stop();
    };
  }, [match]);

  const start = useCallback((cfg: OfflineConfig) => match.start(cfg), [match]);
  const stop = useCallback(() => match.stop(), [match]);
  const reveal = useCallback(
    (playerId: string) => {
      match.ctl?.revealRole(playerId);
      match.refresh();
    },
    [match],
  );
  const guess = useCallback(
    (playerId: string, targetId: string) => {
      const res = match.ctl?.submitGuess(playerId, targetId);
      match.refresh();
      return !!res?.ok;
    },
    [match],
  );
  const next = useCallback(() => {
    match.ctl?.nextRound();
    match.refresh();
  }, [match]);

  return { state, start, stop, reveal, guess, next };
}
