"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Eye, LogOut, Siren, Volume2, VolumeX } from "lucide-react";
import { useSettings } from "@/lib/stores/settings";
import type { MatchPhase } from "@chor-police/game-engine";
import { roleLabel, roleStyle } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/controls";
import { useReducedMotion } from "@/components/providers";
import { playSound } from "@/lib/audio";
import { useT, type TKey } from "@/lib/i18n";
import { seatsFromViewer, type GameActions, type GameVM } from "@/lib/game/view-model";
import { cn, formatNumber } from "@/lib/utils";
import { SeatBadge, TimerRing, useCountdown } from "./hud";
import { RoundResultPanel, WinnerScreen } from "./panels";
import type { StageSlip } from "./stage-types";
import { TableStage } from "./table-stage";

const OPEN_PHASES: readonly MatchPhase[] = ["ROUND_RESULT", "GAME_COMPLETED"];

export interface GameScreenProps {
  vm: GameVM;
  actions: GameActions;
  /** Rendered above everything (pass-and-play privacy screens). */
  overlay?: ReactNode;
  /** Pass-and-play: replace "fold back" with "hide & pass" and notify. */
  foldLabel?: string;
  onFold?: () => void;
  /** Hide the persistent "your role" badge (shared devices). */
  sharedDevice?: boolean;
  /** Who may make the guess on this device (defaults to the viewer). */
  guesserId?: string | null;
  onHome: () => void;
}

export function GameScreen({
  vm,
  actions,
  overlay,
  foldLabel,
  onFold,
  sharedDevice,
  guesserId,
  onHome,
}: GameScreenProps) {
  const { t, lang } = useT();
  const reducedMotion = useReducedMotion();
  const muted = useSettings((s) => s.muted);
  const setSettings = useSettings((s) => s.set);
  const [ownOpen, setOwnOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const seconds = useCountdown(vm.phase === "POLICE_GUESS" ? vm.deadline : null);

  // Reset per-phase UI state.
  const phaseKey = `${vm.matchId}:${vm.phaseSeq}`;
  const [lastKey, setLastKey] = useState(phaseKey);
  const [lastViewer, setLastViewer] = useState(vm.viewerId);
  if (lastKey !== phaseKey || lastViewer !== vm.viewerId) {
    setLastKey(phaseKey);
    setLastViewer(vm.viewerId);
    // Keep a just-opened slip readable when the last peek moves the table to POLICE_GUESS.
    if (!["SECRET_ROLE_REVEAL", "POLICE_GUESS"].includes(vm.phase) || lastViewer !== vm.viewerId)
      setOwnOpen(false);
    setSelected(null);
    setSubmitting(false);
  }

  const guesser = guesserId !== undefined ? guesserId : vm.viewerId;
  const iAmPolice =
    vm.phase === "POLICE_GUESS" && !!vm.policeId && vm.policeId === guesser && !vm.result;
  const ordered = useMemo(
    () => seatsFromViewer(vm.seats, vm.viewerId ?? vm.seats[0]?.id ?? null),
    [vm.seats, vm.viewerId],
  );

  const slips: StageSlip[] = ordered.map((s) => {
    const isOwn = s.id === vm.viewerId;
    const resultRole =
      vm.result && OPEN_PHASES.includes(vm.phase) ? (vm.result.assignments[s.id] ?? null) : null;
    const policePublic = vm.phase === "POLICE_GUESS" && s.id === vm.policeId;
    const role = resultRole ?? (isOwn ? vm.viewerRole : policePublic ? "police" : null);
    return {
      seatId: s.id,
      role,
      open: !!resultRole || policePublic || (isOwn && ownOpen && !!vm.viewerRole),
      peeked: s.hasRevealed,
      isOwn,
    };
  });

  const canTapOwn =
    !!vm.viewerRole &&
    !ownOpen &&
    (vm.phase === "SECRET_ROLE_REVEAL" ||
      (vm.phase === "POLICE_GUESS" && vm.policeId !== vm.viewerId && !sharedDevice));

  const openOwn = () => {
    if (!vm.viewerRole) return;
    playSound("unfold");
    setOwnOpen(true);
    if (!vm.viewerHasRevealed) actions.reveal();
  };
  const foldOwn = () => {
    playSound("fold");
    setOwnOpen(false);
    onFold?.();
  };

  // Auto-fold after a peek (online/bots) so the role isn't left on screen.
  useEffect(() => {
    if (!ownOpen || onFold) return;
    const id = setTimeout(() => setOwnOpen(false), 4500);
    return () => clearTimeout(id);
  }, [ownOpen, onFold]);

  // Sound design follows the authoritative phase.
  useEffect(() => {
    switch (vm.phase) {
      case "STARTING":
        playSound("start");
        break;
      case "SHUFFLING":
        playSound("shuffle");
        break;
      case "ROLE_DISTRIBUTION":
        playSound("fold");
        break;
      case "ROUND_RESULT": {
        const correct = vm.result?.correct;
        const id = setTimeout(() => {
          playSound(correct ? "correct" : "wrong");
          setTimeout(() => playSound("points"), 900);
        }, 450);
        return () => clearTimeout(id);
      }
      case "GAME_COMPLETED":
        playSound("winner");
        break;
    }
  }, [vm.phase, vm.phaseSeq, vm.result?.correct]);

  // Tick-tock suspense while the Police decides.
  useEffect(() => {
    if (vm.phase !== "POLICE_GUESS" || vm.result) return;
    const id = setInterval(() => playSound("tick"), 1000);
    return () => clearInterval(id);
  }, [vm.phase, vm.result]);

  const submit = async () => {
    if (!selected || submitting) return;
    setSubmitting(true);
    playSound("select");
    const ok = await actions.guess(selected);
    if (!ok) setSubmitting(false);
  };

  const spotlightIndex = (() => {
    if (vm.phase !== "POLICE_GUESS") return null;
    const id = selected ?? null;
    if (!id) return null;
    const i = ordered.findIndex((s) => s.id === id);
    return i >= 0 ? i : null;
  })();

  const police = vm.seats.find((s) => s.id === vm.policeId);
  const selectedSeat = vm.seats.find((s) => s.id === selected);

  return (
    <div
      className="bg-stage fixed inset-0 flex flex-col overflow-hidden text-paper"
      data-testid="game-screen"
      data-phase={vm.phase}
    >
      {/* HUD */}
      <header className="safe-px safe-pt relative z-30 flex items-center gap-2 pb-2">
        <button
          onClick={() => setLeaveOpen(true)}
          className="grid size-10 place-items-center rounded-full bg-white/10 hover:bg-white/20"
          aria-label={t("game.leave")}
        >
          <LogOut className="size-5 -scale-x-100" />
        </button>
        <div className="min-w-0 flex-1 text-center">
          <p
            className="text-xs font-semibold uppercase tracking-wider text-gold-soft"
            data-testid="round-indicator"
          >
            {t("common.round")} {formatNumber(Math.max(vm.round, 1), lang)} {t("common.of")}{" "}
            {formatNumber(vm.totalRounds, lang)}
          </p>
          <AnimatePresence mode="wait">
            <motion.p
              key={vm.phase}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="truncate text-sm font-semibold sm:text-base"
              role="status"
            >
              {t(`phase.${vm.phase}` as TKey)}
            </motion.p>
          </AnimatePresence>
        </div>
        {seconds !== null ? (
          <TimerRing seconds={seconds} total={vm.guessSeconds ?? seconds} />
        ) : (
          <span className="size-11" />
        )}
        <button
          onClick={() => {
            setSettings({ muted: !muted });
            if (muted) setTimeout(() => playSound("click"), 30);
          }}
          className="grid size-10 place-items-center rounded-full bg-white/10 hover:bg-white/20"
          aria-label={muted ? t("common.unmute") : t("common.mute")}
          aria-pressed={muted}
          data-testid="game-mute"
        >
          {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
        </button>
      </header>

      {/* Stage */}
      <div className="relative min-h-0 flex-1">
        <TableStage
          phase={vm.phase}
          phaseSeq={vm.phaseSeq}
          slips={slips}
          canTapOwn={canTapOwn}
          onTapOwn={openOwn}
          spotlightIndex={spotlightIndex}
          suspense={vm.phase === "POLICE_GUESS"}
          rules={vm.rules}
          roleLanguage={vm.roleLanguage}
          uiLang={lang}
          reducedMotion={reducedMotion}
          timeScale={vm.animationScale}
          skipCinematics={vm.skipCinematics}
        />
        {ordered.map((s, i) => (
          <SeatBadge
            key={s.id}
            seat={s}
            position={i}
            vm={vm}
            phase={vm.phase}
            selectable={iAmPolice && !submitting && s.id !== vm.policeId}
            selected={selected === s.id}
            onSelect={() => {
              playSound("select");
              setSelected(s.id);
            }}
          />
        ))}
      </div>

      {/* Action bar */}
      <footer className="safe-px safe-pb relative z-30 min-h-24 pt-2">
        <AnimatePresence mode="wait">
          {ownOpen && vm.viewerRole && (
            <motion.div
              key="role-card"
              initial={{ y: 40, opacity: 0, rotate: -3 }}
              animate={{ y: 0, opacity: 1, rotate: 0 }}
              exit={{ y: 40, opacity: 0 }}
              className="bg-notebook mx-auto flex max-w-sm items-center gap-3 rounded-2xl p-3 text-ink shadow-[var(--shadow-lift)]"
              data-testid="role-card"
              data-role={vm.viewerRole}
            >
              <span className="text-4xl" aria-hidden>
                {roleStyle(vm.viewerRole).emoji}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-ink-soft">
                  {t("game.yourRole")}
                </span>
                <span
                  className="block font-hand text-3xl leading-tight"
                  style={{ color: roleStyle(vm.viewerRole).color }}
                >
                  {roleLabel(vm.rules, vm.viewerRole, vm.roleLanguage, lang)}
                </span>
              </span>
              <Button size="sm" variant="paper" onClick={foldOwn} silent data-testid="fold-slip">
                {foldLabel ?? t("game.hide")}
              </Button>
            </motion.div>
          )}
          {!ownOpen && vm.phase === "SECRET_ROLE_REVEAL" && (
            <motion.div
              key="reveal"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center gap-2 text-center"
            >
              {canTapOwn && !vm.viewerHasRevealed ? (
                <Button variant="gold" size="lg" onClick={openOwn} silent data-testid="reveal-slip">
                  <Eye /> {t("game.tapToReveal")}
                </Button>
              ) : (
                <p className="text-sm text-paper/80">
                  {t("game.waitingReveal", {
                    n: formatNumber(vm.seats.filter((s) => s.hasRevealed).length, lang),
                  })}
                </p>
              )}
            </motion.div>
          )}
          {!ownOpen && vm.phase === "POLICE_GUESS" && (
            <motion.div
              key="guess"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-col items-center gap-2 text-center"
            >
              {iAmPolice ? (
                <>
                  <p className="flex items-center gap-1.5 font-semibold text-gold-soft">
                    <Siren className="size-5" />{" "}
                    {selectedSeat ? t("game.pickSuspect") : t("game.youArePolice")}
                  </p>
                  <Button
                    variant="danger"
                    size="lg"
                    disabled={!selected || submitting}
                    onClick={submit}
                    data-testid="accuse"
                    silent
                    className="min-w-56"
                  >
                    {submitting
                      ? t("game.locked")
                      : selectedSeat
                        ? t("game.accuse", { name: selectedSeat.name })
                        : t("game.pickSuspect")}
                  </Button>
                </>
              ) : (
                <p className="text-sm text-paper/85" data-testid="police-thinking">
                  {t("game.policeThinking", { name: police?.name ?? "?" })}
                </p>
              )}
            </motion.div>
          )}
          {!ownOpen &&
            ["STARTING", "SHUFFLING", "ROLE_DISTRIBUTION", "NEXT_ROUND"].includes(vm.phase) && (
              <motion.p
                key="wait"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="pt-3 text-center text-sm text-paper/70"
              >
                {t(`phase.${vm.phase}` as TKey)}
              </motion.p>
            )}
        </AnimatePresence>
        {!sharedDevice &&
          vm.viewerRole &&
          vm.viewerHasRevealed &&
          !ownOpen &&
          !vm.result &&
          vm.phase !== "SECRET_ROLE_REVEAL" && (
            <p className={cn("mt-1 text-center text-xs text-paper/50")}>
              {t("game.yourRole")}: {roleLabel(vm.rules, vm.viewerRole, vm.roleLanguage, lang)}
            </p>
          )}
      </footer>

      {vm.phase === "ROUND_RESULT" && vm.result && (
        <RoundResultPanel vm={vm} onNext={actions.next} reducedMotion={reducedMotion} />
      )}
      {vm.phase === "GAME_COMPLETED" && vm.standings && (
        <WinnerScreen
          vm={vm}
          onRematch={actions.rematch}
          onHome={onHome}
          reducedMotion={reducedMotion}
        />
      )}
      {overlay}

      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen} title={t("game.leave")}>
        <p className="mb-4 text-ink-soft">
          {vm.mode === "online" ? t("game.leaveConfirm") : t("game.leave") + "?"}
        </p>
        <div className="flex gap-3">
          <Button variant="paper" className="flex-1" onClick={() => setLeaveOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            data-testid="confirm-leave"
            onClick={actions.leave}
          >
            {t("common.confirm")}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
