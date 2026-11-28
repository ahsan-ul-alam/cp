"use client";

import { Logo } from "@/components/common";
import { useT } from "@/lib/i18n";

/**
 * Branded full-screen loading state (room join, route suspense). Uses the brand mark so the
 * final logo appears here automatically once the brand assets are swapped in.
 */
export function LoadingScreen({ label, children }: { label?: string; children?: React.ReactNode }) {
  const { t } = useT();
  return (
    <main
      className="bg-classroom flex min-h-dvh flex-col items-center justify-center gap-6 p-6 text-center"
      aria-busy="true"
    >
      <Logo size="md" />
      <div className="flex items-center gap-2 text-walnut-dark" role="status">
        <span
          className="size-2.5 animate-bounce rounded-full bg-walnut [animation-delay:-0.3s]"
          aria-hidden
        />
        <span
          className="size-2.5 animate-bounce rounded-full bg-walnut [animation-delay:-0.15s]"
          aria-hidden
        />
        <span className="size-2.5 animate-bounce rounded-full bg-walnut" aria-hidden />
        <span className="ml-1 font-semibold">{label ?? t("common.loading")}</span>
      </div>
      {children}
    </main>
  );
}

/** Overlay shown on the stage while the 3D chunk downloads (can take seconds on 3G). */
export function StageLoading() {
  const { t } = useT();
  return (
    <div className="absolute inset-0 grid place-items-center" role="status" aria-live="polite">
      <span className="rounded-full bg-black/40 px-4 py-2 text-sm font-semibold text-paper/85 backdrop-blur">
        {t("loading.desk")}
      </span>
    </div>
  );
}
