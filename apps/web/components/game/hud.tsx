"use client";

import { motion, useMotionValue, useTransform, animate } from "motion/react";
import { useEffect, useState } from "react";
import { Check, Shield } from "lucide-react";
import { roleName, type MatchPhase } from "@chor-police/game-engine";
import { Avatar, RoleChip } from "@/components/common";
import { useT } from "@/lib/i18n";
import type { GameVM, SeatVM } from "@/lib/game/view-model";
import { cn, formatNumber } from "@/lib/utils";

export function useCountdown(deadline: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (deadline === null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [deadline]);
  if (deadline === null) return null;
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

export function AnimatedNumber({ value, lang }: { value: number; lang: "bn" | "en" }) {
  const mv = useMotionValue(value);
  const text = useTransform(mv, (v) => formatNumber(Math.round(v), lang));
  useEffect(() => {
    const c = animate(mv, value, { duration: 0.9, ease: "easeOut" });
    return () => c.stop();
  }, [mv, value]);
  return <motion.span>{text}</motion.span>;
}

export function TimerRing({ seconds, total }: { seconds: number; total: number }) {
  const { lang } = useT();
  const frac = total > 0 ? seconds / total : 0;
  const r = 16;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid size-11 place-items-center" role="timer" aria-live="off">
      <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke="rgb(255 255 255 / 0.15)"
          strokeWidth="4"
        />
        <circle
          cx="20"
          cy="20"
          r={r}
          fill="none"
          stroke={seconds <= 5 ? "var(--danger)" : "var(--gold)"}
          strokeWidth="4"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          strokeLinecap="round"
          style={{ transition: "stroke-dashoffset 0.25s linear" }}
        />
      </svg>
      <span className={cn("text-sm font-bold", seconds <= 5 ? "text-danger" : "text-paper")}>
        {formatNumber(seconds, lang)}
      </span>
    </div>
  );
}

const SEAT_CLASS = [
  "bottom-2 left-1/2 -translate-x-1/2 flex-row",
  "left-2 top-1/2 -translate-y-1/2 flex-col",
  "top-2 left-1/2 -translate-x-1/2 flex-row",
  "right-2 top-1/2 -translate-y-1/2 flex-col",
];

export function SeatBadge({
  seat,
  position,
  vm,
  phase,
  selectable,
  selected,
  onSelect,
}: {
  seat: SeatVM;
  position: number;
  vm: GameVM;
  phase: MatchPhase;
  selectable: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  const { t, lang } = useT();
  const isPolice = vm.policeId === seat.id;
  const resultRole = vm.result?.assignments[seat.id] ?? null;
  const delta = vm.result?.points[seat.id];
  const Tag = selectable ? motion.button : motion.div;
  return (
    <Tag
      type={selectable ? "button" : undefined}
      onClick={selectable ? onSelect : undefined}
      data-testid={`seat-${seat.name}`}
      data-seat-id={seat.id}
      aria-pressed={selectable ? selected : undefined}
      className={cn(
        "absolute z-20 flex items-center gap-2 rounded-2xl border px-2 py-1.5 text-left backdrop-blur-md transition-colors",
        SEAT_CLASS[position],
        position === 1 || position === 3 ? "max-w-24 text-center" : "max-w-[46%]",
        selected
          ? "border-gold bg-gold/30 ring-4 ring-gold"
          : selectable
            ? "border-gold/60 bg-black/45 hover:bg-black/60"
            : "border-white/10 bg-black/35",
        selectable && "cursor-pointer",
      )}
      animate={{ scale: selected ? 1.08 : 1 }}
      transition={{ duration: 0.2 }}
    >
      {selectable && !selected && (
        // Glow-only pulse: draws the eye without moving the tap target.
        <span
          className="pointer-events-none absolute -inset-1 animate-pulse rounded-2xl ring-2 ring-gold/70"
          aria-hidden
        />
      )}
      <Avatar
        avatar={seat.avatar}
        size={position === 0 ? 40 : 36}
        isBot={seat.isBot}
        isHost={seat.isHost}
        offline={!seat.connected}
      />
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-paper">
          {seat.isViewer && vm.mode !== "local" ? t("common.you") : seat.name}
        </span>
        <span className="flex flex-wrap items-center justify-center gap-1 text-xs text-paper/75">
          <span className="font-display font-semibold text-gold-soft">
            <AnimatedNumber value={seat.total} lang={lang} />
          </span>
          {phase === "SECRET_ROLE_REVEAL" && seat.hasRevealed && (
            <Check className="size-3.5 text-emerald" aria-label="peeked" />
          )}
          {isPolice && !resultRole && (
            <span className="inline-flex items-center gap-0.5 rounded-full bg-sky px-1.5 text-[10px] font-bold text-paper">
              <Shield className="size-3" />
              {roleName(vm.rules, "police", lang)}
            </span>
          )}
        </span>
        {resultRole && (
          <span className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
            <RoleChip
              role={resultRole}
              rules={vm.rules}
              mode={vm.roleLanguage}
              className="text-[10px]"
            />
            {delta !== undefined && (
              <span
                className={cn(
                  "text-xs font-bold",
                  delta > 0 ? "text-emerald" : delta < 0 ? "text-danger" : "text-paper/60",
                )}
              >
                {delta > 0 ? "+" : ""}
                {formatNumber(delta, lang)}
              </span>
            )}
          </span>
        )}
      </span>
    </Tag>
  );
}
