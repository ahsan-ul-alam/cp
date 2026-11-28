"use client";

import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Play } from "lucide-react";
import {
  botNames,
  computeMatchStats,
  computeStandings,
  createSeededRng,
  type BotDifficulty,
  type MatchState,
} from "@chor-police/game-engine";
import { resolvedRounds, useOfflineTelemetry } from "@/lib/analytics/telemetry";
import { AVATARS } from "@chor-police/shared";
import { ProfileEditor, TopBar } from "@/components/common";
import { GameScreen } from "@/components/game/game-screen";
import { Button } from "@/components/ui/button";
import { Panel, Segmented } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { recordDeviceMatch } from "@/lib/game/local-stats";
import { useOfflineMatch } from "@/lib/game/offline";
import { fromMatchState, type GameActions } from "@/lib/game/view-model";
import { useProfile } from "@/lib/stores/profile";
import { useSettings } from "@/lib/stores/settings";
import { OfflineRules } from "./offline-setup";

const ME = "me";

export function BotGame() {
  const { t, lang } = useT();
  const router = useRouter();
  const profile = useProfile();
  const settings = useSettings();
  const [playing, setPlaying] = useState(false);
  const latest = useRef<MatchState | null>(null);
  const telemetry = useOfflineTelemetry("bots", () => resolvedRounds(latest.current));
  const match = useOfflineMatch((e, state) => {
    latest.current = state;
    if (e.type === "completed") {
      const mine = computeMatchStats(state).find((s) => s.playerId === ME);
      const standing = computeStandings(state.players, state.totals).find((s) => s.playerId === ME);
      if (mine) recordDeviceMatch(mine, standing);
      telemetry.completed();
    }
  });

  const name = profile.name.trim() || (lang === "bn" ? "আমি" : "Me");

  const start = () => {
    const rng = createSeededRng(Date.now() & 0xffffffff);
    const names = botNames(lang, 3, rng);
    const avatars = AVATARS.filter((a) => a.id !== profile.avatar);
    match.start({
      players: [
        { id: ME, name, avatar: profile.avatar, isBot: false },
        ...names.map((n, i) => ({
          id: `bot${i + 1}`,
          name: n,
          avatar: avatars[(rng.int(avatars.length) + i * 3) % avatars.length]!.id,
          isBot: true,
          botDifficulty: settings.botDifficulty,
        })),
      ],
      totalRounds: settings.offlineRounds,
      guessTimerSec: settings.offlineGuessTimer,
      animationSpeed: settings.animationSpeed,
      skipCinematics: settings.skipAnimations,
      waitForAll: false,
    });
    telemetry.started({
      totalRounds: settings.offlineRounds,
      humanPlayers: 1,
      botPlayers: 3,
      botDifficulty: settings.botDifficulty,
    });
    setPlaying(true);
  };

  const vm = useMemo(
    () =>
      match.state
        ? fromMatchState(match.state, {
            mode: "bots",
            viewerId: ME,
            roleLanguage: "both",
            animationScale: { slow: 1.4, normal: 1, fast: 0.6 }[settings.animationSpeed],
            skipCinematics: settings.skipAnimations,
          })
        : null,
    [match.state, settings.animationSpeed, settings.skipAnimations],
  );

  const actions: GameActions = {
    reveal: () => match.reveal(ME),
    guess: async (target) => match.guess(ME, target),
    next: () => match.next(),
    rematch: start,
    leave: () => {
      telemetry.abandoned();
      match.stop();
      setPlaying(false);
    },
  };

  if (playing && vm)
    return <GameScreen vm={vm} actions={actions} onHome={() => router.push("/")} />;

  return (
    <main className="bg-classroom min-h-dvh">
      <TopBar back="/" title={t("bots.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <Panel>
          <h2 className="mb-3 font-bold text-ink">{t("profile.title")}</h2>
          <ProfileEditor
            name={profile.name}
            avatar={profile.avatar}
            onChange={profile.setProfile}
          />
        </Panel>
        <Panel className="space-y-3">
          <div className="space-y-1.5">
            <span className="text-sm font-semibold text-ink-soft">
              {t("settings.botDifficulty")}
            </span>
            <Segmented<BotDifficulty>
              label={t("settings.botDifficulty")}
              value={settings.botDifficulty}
              onValueChange={(v) => settings.set({ botDifficulty: v })}
              options={(["easy", "medium", "hard"] as const).map((d) => ({
                value: d,
                label: t(`settings.difficulty.${d}`),
              }))}
            />
            <p className="text-xs leading-relaxed text-ink-soft">{t("settings.botNote")}</p>
          </div>
          <OfflineRules />
        </Panel>
        <Button
          size="lg"
          variant="gold"
          className="w-full"
          onClick={start}
          data-testid="start-bots"
        >
          <Play /> {t("bots.start")}
        </Button>
      </div>
    </main>
  );
}
