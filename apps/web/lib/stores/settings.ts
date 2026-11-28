"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { BotDifficulty } from "@chor-police/game-engine";
import type { AnimationSpeed } from "@chor-police/shared";

export type GraphicsSetting = "auto" | "high" | "medium" | "low" | "2d";
export type ReducedMotionSetting = "system" | "on" | "off";

export interface SettingsState {
  language: "bn" | "en";
  masterVolume: number;
  sfxVolume: number;
  music: boolean;
  muted: boolean;
  graphics: GraphicsSetting;
  reducedMotion: ReducedMotionSetting;
  skipAnimations: boolean;
  animationSpeed: AnimationSpeed;
  botDifficulty: BotDifficulty;
  offlineRounds: number;
  offlineGuessTimer: number;
  showOnLeaderboard: boolean;
  set: (patch: Partial<Omit<SettingsState, "set">>) => void;
}

const safeStorage = createJSONStorage(() => {
  try {
    return window.localStorage;
  } catch {
    const mem = new Map<string, string>();
    return {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    };
  }
});

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      language: "bn",
      masterVolume: 0.8,
      sfxVolume: 0.9,
      music: false,
      muted: false,
      graphics: "auto",
      reducedMotion: "system",
      skipAnimations: false,
      animationSpeed: "normal",
      botDifficulty: "medium",
      offlineRounds: 5,
      offlineGuessTimer: 30,
      showOnLeaderboard: true,
      set: (patch) => set(patch),
    }),
    { name: "cp.settings", version: 1, storage: safeStorage, skipHydration: true },
  ),
);
