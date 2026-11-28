"use client";

import { useSyncExternalStore } from "react";
import { useProfile } from "./profile";

/** True once the persisted profile has been read from localStorage. */
export function useProfileHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => useProfile.persist.onFinishHydration(cb),
    () => useProfile.persist.hasHydrated(),
    () => false,
  );
}
