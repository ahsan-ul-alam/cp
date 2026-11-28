"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { AVATARS, type AvatarId } from "@chor-police/shared";

interface ProfileState {
  name: string;
  avatar: AvatarId;
  localNames: [string, string, string, string];
  setProfile: (p: { name?: string; avatar?: AvatarId }) => void;
  setLocalNames: (names: [string, string, string, string]) => void;
}

export const useProfile = create<ProfileState>()(
  persist(
    (set) => ({
      name: "",
      // Deterministic default so server and client render the same markup.
      avatar: AVATARS[0].id,
      localNames: ["", "", "", ""],
      setProfile: (p) => set(p),
      setLocalNames: (localNames) => set({ localNames }),
    }),
    {
      name: "cp.profile",
      version: 1,
      storage: createJSONStorage(() => window.localStorage),
      skipHydration: true,
    },
  ),
);
