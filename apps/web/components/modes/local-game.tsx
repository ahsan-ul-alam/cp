"use client";

import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { EyeOff, Play, ShieldAlert } from "lucide-react";
import type { MatchState } from "@chor-police/game-engine";
import { resolvedRounds, useOfflineTelemetry } from "@/lib/analytics/telemetry";
import { AVATARS, NICKNAME_MAX, sanitizeText } from "@chor-police/shared";
import { Avatar, TopBar } from "@/components/common";
import { GameScreen } from "@/components/game/game-screen";
import { Button } from "@/components/ui/button";
import { Input, Panel } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { useOfflineMatch } from "@/lib/game/offline";
import { fromMatchState, type GameActions } from "@/lib/game/view-model";
import { useProfile } from "@/lib/stores/profile";
import { useSettings } from "@/lib/stores/settings";
import { OfflineRules } from "./offline-setup";

type Handoff =
  | { stage: "pass"; index: number }
  | { stage: "viewing"; index: number }
  | { stage: "police-pass" }
  | { stage: "police" }
  | null;

const LOCAL_AVATARS = [AVATARS[0].id, AVATARS[1].id, AVATARS[2].id, AVATARS[3].id];

function PrivacyScreen({
  avatar,
  heading,
  name,
  action,
  onConfirm,
  testId,
}: {
  avatar: string;
  heading: string;
  name: string;
  action: string;
  onConfirm: () => void;
  testId: string;
}) {
  return (
    <motion.div
      className="bg-notebook fixed inset-0 z-[60] flex flex-col items-center justify-center gap-5 p-6 text-center text-ink"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      data-testid="privacy-screen"
    >
      <EyeOff className="size-10 text-walnut/60" />
      <p className="text-lg font-semibold text-ink-soft">{heading}</p>
      <Avatar avatar={avatar} size={88} />
      <p className="font-hand text-5xl text-walnut-dark">{name}</p>
      <Button size="lg" variant="primary" onClick={onConfirm} data-testid={testId}>
        {action}
      </Button>
    </motion.div>
  );
}

export function LocalGame() {
  const { t } = useT();
  const router = useRouter();
  const settings = useSettings();
  const storedNames = useProfile((s) => s.localNames);
  const setLocalNames = useProfile((s) => s.setLocalNames);
  const [draft, setDraft] = useState<string[] | null>(null);
  const names = draft ?? storedNames;
  const [playing, setPlaying] = useState(false);
  const [handoff, setHandoff] = useState<Handoff>(null);
  const [handoffKey, setHandoffKey] = useState<string | null>(null);
  const latest = useRef<MatchState | null>(null);
  // Anonymous: four unidentified local participants, no names or roles are reported.
  const telemetry = useOfflineTelemetry("local", () => resolvedRounds(latest.current));
  const match = useOfflineMatch((e, s) => {
    latest.current = s;
    if (e.type === "completed") telemetry.completed();
  });

  const players = useMemo(
    () =>
      [0, 1, 2, 3].map((i) => ({
        id: `p${i + 1}`,
        name:
          sanitizeText(names[i] ?? "").slice(0, NICKNAME_MAX) || t("local.player", { n: i + 1 }),
        avatar: LOCAL_AVATARS[i]!,
        isBot: false,
      })),
    [names, t],
  );

  const state = match.state;
  // Begin the hand-off sequence when a round's slips are dealt.
  const roundKey = state ? `${state.id}:${state.rounds.length}` : null;
  if (state && state.phase === "SECRET_ROLE_REVEAL" && handoffKey !== roundKey) {
    setHandoffKey(roundKey);
    setHandoff({ stage: "pass", index: 0 });
  }
  if (
    state &&
    state.phase === "POLICE_GUESS" &&
    handoff?.stage !== "police" &&
    handoff?.stage !== "police-pass"
  ) {
    setHandoff({ stage: "police-pass" });
  }
  if (state && !["SECRET_ROLE_REVEAL", "POLICE_GUESS"].includes(state.phase) && handoff !== null) {
    setHandoff(null);
  }

  const round = state?.rounds[state.rounds.length - 1];
  const policeId = round
    ? Object.entries(round.assignments).find(([, r]) => r === "police")?.[0]
    : undefined;
  const viewerId =
    handoff?.stage === "viewing"
      ? players[handoff.index]!.id
      : handoff?.stage === "police"
        ? (policeId ?? null)
        : null;

  const vm = useMemo(
    () =>
      state
        ? fromMatchState(state, {
            mode: "local",
            viewerId,
            roleLanguage: "both",
            animationScale: { slow: 1.4, normal: 1, fast: 0.6 }[settings.animationSpeed],
            skipCinematics: settings.skipAnimations,
          })
        : null,
    [state, viewerId, settings.animationSpeed, settings.skipAnimations],
  );

  const start = () => {
    setLocalNames(players.map((p) => p.name) as [string, string, string, string]);
    setHandoff(null);
    setHandoffKey(null);
    match.start({
      players,
      totalRounds: settings.offlineRounds,
      guessTimerSec: 0,
      animationSpeed: settings.animationSpeed,
      skipCinematics: settings.skipAnimations,
      waitForAll: true,
    });
    telemetry.started({ totalRounds: settings.offlineRounds, humanPlayers: 4, botPlayers: 0 });
    setPlaying(true);
  };

  const actions: GameActions = {
    // Reveal is recorded when the slip is folded again (see onFold), so the last player
    // isn't interrupted by the phase change while still reading.
    reveal: () => {},
    guess: async (target) => (policeId ? match.guess(policeId, target) : false),
    next: () => match.next(),
    rematch: start,
    leave: () => {
      telemetry.abandoned();
      match.stop();
      setPlaying(false);
    },
  };

  if (playing && vm) {
    let overlay = null;
    if (handoff?.stage === "pass") {
      const p = players[handoff.index]!;
      overlay = (
        <PrivacyScreen
          avatar={p.avatar}
          heading={t("local.passTo")}
          name={p.name}
          action={t("local.iAm", { name: p.name })}
          onConfirm={() => setHandoff({ stage: "viewing", index: handoff.index })}
          testId="privacy-confirm"
        />
      );
    } else if (handoff?.stage === "police-pass") {
      const p = players.find((x) => x.id === policeId);
      if (p) {
        overlay = (
          <PrivacyScreen
            avatar={p.avatar}
            heading={t("local.policeTurn")}
            name={p.name}
            action={t("local.iAmPolice", { name: p.name })}
            onConfirm={() => setHandoff({ stage: "police" })}
            testId="privacy-police"
          />
        );
      }
    }
    return (
      <GameScreen
        vm={vm}
        actions={actions}
        overlay={overlay}
        sharedDevice
        guesserId={handoff?.stage === "police" ? (policeId ?? null) : null}
        foldLabel={t("local.hideAndPass")}
        onFold={() => {
          if (handoff?.stage !== "viewing") return;
          const idx = handoff.index;
          match.reveal(players[idx]!.id);
          if (idx < 3) setHandoff({ stage: "pass", index: idx + 1 });
        }}
        onHome={() => router.push("/")}
      />
    );
  }

  return (
    <main className="bg-classroom min-h-dvh">
      <TopBar back="/" title={t("local.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <Panel className="space-y-3">
          <h2 className="font-bold text-ink">{t("local.names")}</h2>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Avatar avatar={LOCAL_AVATARS[i]!} size={40} />
              <Input
                aria-label={t("local.player", { n: i + 1 })}
                data-testid={`local-name-${i}`}
                placeholder={t("local.player", { n: i + 1 })}
                maxLength={NICKNAME_MAX}
                value={names[i] ?? ""}
                onChange={(e) => {
                  const next = [...names];
                  next[i] = e.target.value;
                  setDraft(next);
                }}
              />
            </div>
          ))}
        </Panel>
        <Panel>
          <OfflineRules showTimer={false} />
        </Panel>
        <p className="flex gap-2 rounded-2xl bg-gold/20 p-3 text-sm leading-relaxed text-walnut-dark">
          <ShieldAlert className="mt-0.5 size-5 shrink-0" />
          {t("local.privacyNote")}
        </p>
        <Button
          size="lg"
          variant="gold"
          className="w-full"
          onClick={start}
          data-testid="start-local"
        >
          <Play /> {t("local.startGame")}
        </Button>
      </div>
    </main>
  );
}
