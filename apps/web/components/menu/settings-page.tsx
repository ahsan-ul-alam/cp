"use client";

import { useMounted } from "@/lib/use-mounted";
import { TopBar } from "@/components/common";
import { Panel, Segmented, Slider, Switch } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { hasWebGL } from "@/lib/quality";
import { loadIdentity } from "@/lib/net/socket";
import {
  useSettings,
  type GraphicsSetting,
  type ReducedMotionSetting,
} from "@/lib/stores/settings";

export function SettingsPage() {
  const { t } = useT();
  const s = useSettings();
  const mounted = useMounted();
  const webglNote = mounted && !hasWebGL();

  const setLeaderboard = async (v: boolean) => {
    s.set({ showOnLeaderboard: v });
    const id = loadIdentity();
    if (!id) return;
    try {
      await fetch("/api/me/stats", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...id, showOnLeaderboard: v }),
      });
    } catch {
      /* offline: applied next time */
    }
  };

  return (
    <main className="bg-classroom min-h-dvh">
      <TopBar back="/" title={t("settings.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <Panel>
          <h2 className="mb-2 font-bold text-ink">{t("common.language")}</h2>
          <Segmented
            label={t("common.language")}
            value={s.language}
            onValueChange={(v) => s.set({ language: v })}
            options={[
              { value: "bn", label: "বাংলা" },
              { value: "en", label: "English" },
            ]}
          />
        </Panel>
        <Panel>
          <h2 className="mb-1 font-bold text-ink">{t("settings.audio")}</h2>
          <Switch
            id="mute"
            checked={s.muted}
            onCheckedChange={(v) => s.set({ muted: v })}
            label={t("settings.mute")}
          />
          <Slider
            label={t("settings.master")}
            value={s.masterVolume}
            onValueChange={(v) => s.set({ masterVolume: v })}
            disabled={s.muted}
          />
          <Slider
            label={t("settings.sfx")}
            value={s.sfxVolume}
            onValueChange={(v) => s.set({ sfxVolume: v })}
            disabled={s.muted}
          />
          <Switch
            id="music"
            checked={s.music}
            onCheckedChange={(v) => s.set({ music: v })}
            label={t("settings.music")}
          />
        </Panel>
        <Panel className="space-y-3">
          <h2 className="font-bold text-ink">{t("settings.display")}</h2>
          <div className="space-y-1.5">
            <span className="text-sm font-semibold text-ink-soft">{t("settings.graphics")}</span>
            <Segmented<GraphicsSetting>
              label={t("settings.graphics")}
              value={s.graphics}
              onValueChange={(v) => s.set({ graphics: v })}
              options={(["auto", "high", "medium", "low", "2d"] as const).map((g) => ({
                value: g,
                label: t(`settings.graphics.${g}`),
              }))}
            />
            {webglNote && <p className="text-xs text-danger">{t("error.webgl")}</p>}
          </div>
          <div className="space-y-1.5">
            <span className="text-sm font-semibold text-ink-soft">
              {t("settings.reducedMotion")}
            </span>
            <Segmented<ReducedMotionSetting>
              label={t("settings.reducedMotion")}
              value={s.reducedMotion}
              onValueChange={(v) => s.set({ reducedMotion: v })}
              options={[
                { value: "system", label: t("settings.graphics.auto") },
                { value: "on", label: "✓" },
                { value: "off", label: "✕" },
              ]}
            />
          </div>
          <Switch
            id="skip-anim"
            checked={s.skipAnimations}
            onCheckedChange={(v) => s.set({ skipAnimations: v })}
            label={t("settings.skip")}
          />
        </Panel>
        <Panel>
          <Switch
            id="lb-visible"
            checked={s.showOnLeaderboard}
            onCheckedChange={setLeaderboard}
            label={t("settings.leaderboardVisible")}
          />
        </Panel>
      </div>
    </main>
  );
}
