"use client";

import { useState } from "react";
import {
  createPresetRules,
  ROLE_IDS,
  SCORING_PRESET_IDS,
  type ScoringPresetId,
  type ScoringRules,
} from "@chor-police/game-engine";
import { MAX_ROUNDS, ROUND_PRESETS, type RoomSettings } from "@chor-police/shared";
import { RoleChip } from "@/components/common";
import { Segmented, Switch } from "@/components/ui/controls";
import { useT, type TKey } from "@/lib/i18n";
import { formatNumber } from "@/lib/utils";

/** Host-editable room settings; read-only for everyone else and locked during a match. */
export function RoomSettingsEditor({
  settings,
  editable,
  onChange,
}: {
  settings: RoomSettings;
  editable: boolean;
  onChange: (patch: Partial<RoomSettings>) => void;
}) {
  const { t, lang } = useT();
  const [customRounds, setCustomRounds] = useState(
    !(ROUND_PRESETS as readonly number[]).includes(settings.totalRounds),
  );
  const disabled = !editable;
  const preset = settings.rules.preset;

  const setRules = (rules: ScoringRules) => onChange({ rules });

  return (
    <div className="space-y-4" data-testid="room-settings">
      {!editable && <p className="text-xs text-ink-soft">{t("lobby.settingsLocked")}</p>}
      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.rounds")}</span>
        <div className="flex gap-2">
          <Segmented
            className="flex-1"
            disabled={disabled}
            label={t("settings.rounds")}
            value={customRounds ? "custom" : String(settings.totalRounds)}
            onValueChange={(v) => {
              if (v === "custom") return setCustomRounds(true);
              setCustomRounds(false);
              onChange({ totalRounds: Number(v) });
            }}
            options={[
              ...ROUND_PRESETS.map((n) => ({ value: String(n), label: formatNumber(n, lang) })),
              { value: "custom", label: t("settings.custom") },
            ]}
          />
          {customRounds && (
            <input
              type="number"
              min={1}
              max={MAX_ROUNDS}
              disabled={disabled}
              data-testid="custom-rounds"
              aria-label={t("settings.custom")}
              defaultValue={settings.totalRounds}
              onBlur={(e) =>
                onChange({
                  totalRounds: Math.min(
                    MAX_ROUNDS,
                    Math.max(1, Math.round(Number(e.target.value) || 1)),
                  ),
                })
              }
              className="h-11 w-16 rounded-xl border border-walnut/25 bg-white/80 text-center"
            />
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.timer")}</span>
        <Segmented
          disabled={disabled}
          label={t("settings.timer")}
          value={String(settings.guessTimerSec)}
          onValueChange={(v) =>
            onChange({ guessTimerSec: Number(v) as RoomSettings["guessTimerSec"] })
          }
          options={[0, 15, 30, 60, 120].map((n) => ({
            value: String(n),
            label:
              n === 0
                ? t("settings.timerOff")
                : t("settings.seconds", { n: formatNumber(n, lang) }),
          }))}
        />
      </div>

      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.animSpeed")}</span>
        <Segmented
          disabled={disabled}
          label={t("settings.animSpeed")}
          value={settings.animationSpeed}
          onValueChange={(v) => onChange({ animationSpeed: v })}
          options={(["slow", "normal", "fast"] as const).map((s) => ({
            value: s,
            label: t(`settings.speed.${s}`),
          }))}
        />
        <Switch
          id="skip-cine"
          disabled={disabled}
          checked={settings.skipCinematics}
          onCheckedChange={(v) => onChange({ skipCinematics: v })}
          label={t("settings.skip")}
        />
      </div>

      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.roleLang")}</span>
        <Segmented
          disabled={disabled}
          label={t("settings.roleLang")}
          value={settings.roleLanguage}
          onValueChange={(v) => onChange({ roleLanguage: v })}
          options={[
            { value: "bn", label: "বাংলা" },
            { value: "en", label: "English" },
            { value: "both", label: t("settings.roleLang.both") },
          ]}
        />
      </div>

      <Switch
        id="room-public"
        disabled={disabled}
        checked={settings.isPublic}
        onCheckedChange={(v) => onChange({ isPublic: v })}
        label={t("settings.privacy")}
      />

      <div className="space-y-2">
        <span className="text-sm font-semibold text-ink-soft">{t("settings.scoring")}</span>
        <Segmented
          disabled={disabled}
          label={t("settings.scoring")}
          value={preset}
          onValueChange={(v) => {
            if (v === "custom") return setRules({ ...settings.rules, preset: "custom" });
            const next = createPresetRules(v as ScoringPresetId);
            // Keep custom names/points when switching outcome rules.
            next.roles = settings.rules.roles;
            setRules(next);
          }}
          options={[...SCORING_PRESET_IDS, "custom" as const].map((p) => ({
            value: p,
            label: t(`settings.preset.${p}` as TKey),
          }))}
        />
        {preset !== "custom" && (
          <p className="text-xs text-ink-soft">{t(`settings.preset.${preset}.desc` as TKey)}</p>
        )}
        <details className="rounded-xl bg-walnut/5 p-2" open={preset === "custom"}>
          <summary className="cursor-pointer text-sm font-semibold text-ink">
            {t("settings.rolePoints")}
          </summary>
          <div className="mt-2 space-y-2">
            {ROLE_IDS.map((role) => (
              <div key={role} className="grid grid-cols-[auto_1fr_1fr_4.5rem] items-center gap-1.5">
                <RoleChip role={role} rules={settings.rules} mode="bn" className="px-1.5" />
                <input
                  disabled={disabled}
                  aria-label={`${role} bn`}
                  defaultValue={settings.rules.roles[role].name.bn}
                  maxLength={16}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (!v || v === settings.rules.roles[role].name.bn) return;
                    const rules = structuredClone(settings.rules);
                    rules.roles[role].name.bn = v;
                    setRules(rules);
                  }}
                  className="h-9 min-w-0 rounded-lg border border-walnut/20 bg-white/80 px-2 text-sm"
                />
                <input
                  disabled={disabled}
                  aria-label={`${role} en`}
                  defaultValue={settings.rules.roles[role].name.en}
                  maxLength={16}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (!v || v === settings.rules.roles[role].name.en) return;
                    const rules = structuredClone(settings.rules);
                    rules.roles[role].name.en = v;
                    setRules(rules);
                  }}
                  className="h-9 min-w-0 rounded-lg border border-walnut/20 bg-white/80 px-2 text-sm"
                />
                <input
                  type="number"
                  min={0}
                  max={100000}
                  step={50}
                  disabled={disabled}
                  aria-label={`${role} points`}
                  defaultValue={settings.rules.roles[role].points}
                  onBlur={(e) => {
                    const v = Math.max(
                      0,
                      Math.min(100000, Math.round(Number(e.target.value) || 0)),
                    );
                    if (v === settings.rules.roles[role].points) return;
                    const rules = structuredClone(settings.rules);
                    rules.roles[role].points = v;
                    setRules(rules);
                  }}
                  className="h-9 rounded-lg border border-walnut/20 bg-white/80 px-1 text-right text-sm"
                />
              </div>
            ))}
          </div>
        </details>
      </div>
    </div>
  );
}
