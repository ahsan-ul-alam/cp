"use client";

import { useEffect, useSyncExternalStore } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "./ui";

export type AdminTheme = "system" | "light" | "dark";
const KEY = "cp.admin.theme";
const listeners = new Set<() => void>();

function read(): AdminTheme {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function apply(theme: AdminTheme) {
  const root = document.querySelector<HTMLElement>(".admin-root");
  if (!root) return;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
}

export function setAdminTheme(theme: AdminTheme) {
  try {
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch {
    /* storage unavailable: theme lasts for this page */
  }
  apply(theme);
  listeners.forEach((l) => l());
}

export function useAdminTheme(): AdminTheme {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => "system",
  );
}

/** Applies the stored theme to the admin root once mounted. */
export function ThemeSync() {
  useEffect(() => apply(read()), []);
  return null;
}

export function ThemeToggle() {
  const theme = useAdminTheme();
  const next: AdminTheme = theme === "system" ? "light" : theme === "light" ? "dark" : "system";
  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Theme: ${theme}. Switch to ${next}`}
      title={`Theme: ${theme}`}
      onClick={() => setAdminTheme(next)}
    >
      <Icon />
    </Button>
  );
}
