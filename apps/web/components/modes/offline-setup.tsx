"use client";

import { MAX_ROUNDS, ROUND_PRESETS } from "@chor-police/shared";
import { Segmented } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { useSettings } from "@/lib/stores/settings";
import { formatNumber } from "@/lib/utils";

/** Rounds / timer / pacing pickers shared by the offline modes. */
export function OfflineRules({ showTimer = true }: { showTimer?: boolean }) {
  const { t, lang } = useT();
  const s = useSettings();
  const isPreset = (ROUND_PRESETS as readonly number[]).includes(s.offlineRounds);
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.rounds")}</span>
        <div className="flex gap-2">
          <Segmented
            className="flex-1"
            label={t("settings.rounds")}
            value={isPreset ? String(s.offlineRounds) : "custom"}
            onValueChange={(v) => s.set({ offlineRounds: v === "custom" ? 3 : Number(v) })}
            options={[
              ...ROUND_PRESETS.map((n) => ({ value: String(n), label: formatNumber(n, lang) })),
              { value: "custom", label: t("settings.custom") },
            ]}
          />
          {!isPreset && (
            <input
              type="number"
              min={1}
              max={MAX_ROUNDS}
              aria-label={t("settings.custom")}
              value={s.offlineRounds}
              onChange={(e) =>
                s.set({
                  offlineRounds: Math.min(MAX_ROUNDS, Math.max(1, Number(e.target.value) || 1)),
                })
              }
              className="h-11 w-16 rounded-xl border border-walnut/25 bg-white/80 text-center"
            />
          )}
        </div>
      </div>
      {showTimer && (
        <div className="space-y-1.5">
          <span className="text-sm font-semibold text-ink-soft">{t("settings.timer")}</span>
          <Segmented
            label={t("settings.timer")}
            value={String(s.offlineGuessTimer)}
            onValueChange={(v) => s.set({ offlineGuessTimer: Number(v) })}
            options={[0, 15, 30, 60].map((n) => ({
              value: String(n),
              label:
                n === 0
                  ? t("settings.timerOff")
                  : t("settings.seconds", { n: formatNumber(n, lang) }),
            }))}
          />
        </div>
      )}
      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.animSpeed")}</span>
        <Segmented
          label={t("settings.animSpeed")}
          value={s.skipAnimations ? "skip" : s.animationSpeed}
          onValueChange={(v) =>
            v === "skip"
              ? s.set({ skipAnimations: true })
              : s.set({ skipAnimations: false, animationSpeed: v as "slow" | "normal" | "fast" })
          }
          options={[
            { value: "slow", label: t("settings.speed.slow") },
            { value: "normal", label: t("settings.speed.normal") },
            { value: "fast", label: t("settings.speed.fast") },
            { value: "skip", label: "⏭" },
          ]}
        />
      </div>
    </div>
  );
}
