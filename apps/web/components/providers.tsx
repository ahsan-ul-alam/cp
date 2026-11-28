"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { audio } from "@/lib/audio";
import { useProfile } from "@/lib/stores/profile";
import { useSettings } from "@/lib/stores/settings";

/** Hydrates persisted stores, unlocks audio on the first gesture and mirrors a11y prefs. */
export function Providers({ children }: { children: ReactNode }) {
  const language = useSettings((s) => s.language);
  const reducedMotion = useSettings((s) => s.reducedMotion);
  const masterVolume = useSettings((s) => s.masterVolume);
  const sfxVolume = useSettings((s) => s.sfxVolume);
  const muted = useSettings((s) => s.muted);
  const music = useSettings((s) => s.music);

  useEffect(() => {
    void useSettings.persist.rehydrate();
    void useProfile.persist.rehydrate();
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const el = document.documentElement;
    if (reducedMotion === "on") el.dataset.reducedMotion = "true";
    else delete el.dataset.reducedMotion;
  }, [reducedMotion]);

  useEffect(() => {
    audio.setVolumes({ master: masterVolume, sfx: sfxVolume, muted, music });
  }, [masterVolume, sfxVolume, muted, music]);

  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
    const onVis = () => audio.setActive(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <MotionConfig
      reducedMotion={reducedMotion === "on" ? "always" : reducedMotion === "off" ? "never" : "user"}
    >
      {children}
    </MotionConfig>
  );
}

/** True when motion should be minimised (setting or OS preference). */
export function useReducedMotion(): boolean {
  const setting = useSettings((s) => s.reducedMotion);
  const os = useSyncExternalStore(subscribeMotion, readMotion, () => false);
  if (setting === "on") return true;
  if (setting === "off") return false;
  return os;
}

const MOTION_QUERY = "(prefers-reduced-motion: reduce)";
function subscribeMotion(cb: () => void): () => void {
  const mq = window.matchMedia(MOTION_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function readMotion(): boolean {
  return window.matchMedia(MOTION_QUERY).matches;
}
