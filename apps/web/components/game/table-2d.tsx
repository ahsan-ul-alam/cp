"use client";

import { motion } from "motion/react";
import { roleLabel, roleStyle } from "@/components/common";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { StageProps } from "./stage-types";

/** Slip anchor per visual seat [bottom, left, top, right] as % of the table. */
const SEAT_POS = [
  { left: "50%", top: "74%" },
  { left: "20%", top: "46%" },
  { left: "50%", top: "22%" },
  { left: "80%", top: "46%" },
];
const CENTER = { left: "50%", top: "47%" };

const GATHERED = new Set(["STARTING", "SHUFFLING", "NEXT_ROUND"]);

/**
 * Pure CSS/DOM fallback: same choreography as the 3D desk (gather → shuffle → deal →
 * peek → reveal) with transforms only, so low-end devices and no-WebGL browsers keep
 * the full game.
 */
export function Table2D(props: StageProps) {
  const { t } = useT();
  const {
    phase,
    slips,
    canTapOwn,
    onTapOwn,
    spotlightIndex,
    suspense,
    rules,
    roleLanguage,
    uiLang,
    reducedMotion,
  } = props;
  const gathered = GATHERED.has(phase);
  const shuffling = phase === "SHUFFLING" && !reducedMotion && !props.skipCinematics;

  return (
    <div className="absolute inset-0 overflow-hidden" data-testid="table-2d">
      {/* desk */}
      <div
        className="absolute inset-x-[4%] inset-y-[10%] rounded-[2rem] shadow-[inset_0_2px_0_rgb(255_255_255/0.15),0_30px_60px_-20px_rgb(0_0_0/0.7)]"
        style={{
          background:
            "repeating-linear-gradient(92deg, rgb(255 255 255 / 0.03) 0 2px, transparent 2px 14px), repeating-linear-gradient(88deg, rgb(0 0 0 / 0.08) 0 1px, transparent 1px 23px), linear-gradient(160deg, #8a5a35, #6b4226 45%, #573520)",
        }}
      >
        {/* notebook */}
        <div className="bg-notebook absolute left-1/2 top-[38%] h-[24%] w-[34%] -translate-x-1/2 -translate-y-1/2 rotate-[-4deg] rounded-sm opacity-90 shadow-lg" />
        <div className="absolute bottom-[12%] right-[10%] h-2 w-[22%] rotate-[-20deg] rounded-full bg-gradient-to-r from-[#f5d36b] via-[#e9b93a] to-[#f2a3a3] shadow" />
      </div>

      {suspense && (
        <div
          className="pointer-events-none absolute inset-0 bg-black/45 transition-opacity duration-500"
          aria-hidden
        />
      )}

      {slips.map((slip, i) => {
        const pos = gathered ? CENTER : SEAT_POS[i]!;
        const lit = spotlightIndex === i;
        const clickable = slip.isOwn && canTapOwn;
        const label = slip.role ? roleLabel(rules, slip.role, roleLanguage, uiLang) : "";
        return (
          // Only the viewer's own slip is interactive; the others are decorative (the seat
          // badges and result panel carry the same information for assistive tech).
          <motion.div
            key={slip.seatId}
            data-testid={slip.isOwn ? "own-slip" : undefined}
            {...(clickable
              ? {
                  role: "button",
                  tabIndex: 0,
                  onClick: onTapOwn,
                  onKeyDown: (e: React.KeyboardEvent) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onTapOwn();
                    }
                  },
                }
              : { "aria-hidden": true })}
            className={cn(
              "flip-3d absolute h-[13%] min-h-14 w-[22%] min-w-20 max-w-36 -translate-x-1/2 -translate-y-1/2 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-gold",
              clickable && "cursor-pointer",
              lit && "z-10",
            )}
            initial={false}
            animate={{
              left: pos.left,
              top: pos.top,
              rotate: gathered ? (i - 1.5) * 7 : [0, -4, 6, 3][i],
              scale: lit ? 1.15 : clickable ? 1.06 : 1,
            }}
            transition={{
              type: "spring",
              stiffness: 140,
              damping: 18,
              delay: gathered ? 0 : i * 0.08,
            }}
          >
            {clickable && <span className="sr-only">{t("game.tapToReveal")}</span>}
            <span
              aria-hidden
              className={cn(
                "block size-full",
                shuffling && (i % 2 ? "animate-shuffle-a" : "animate-shuffle-b"),
                slip.peeked && !slip.open && phase === "SECRET_ROLE_REVEAL" && "animate-wiggle",
              )}
              style={shuffling ? { animationDelay: `${i * 0.12}s` } : undefined}
            >
              <span className="flip-inner relative block size-full" data-open={slip.open}>
                {/* folded face */}
                <span
                  className={cn(
                    "flip-face paper-card absolute inset-0 grid place-items-center rounded-[4px] border border-walnut/15",
                    lit && "ring-4 ring-gold",
                    clickable && "ring-2 ring-gold/70",
                  )}
                >
                  <span className="absolute inset-x-1 top-1/2 h-px bg-walnut/20" />
                  <span className="font-hand text-xl text-walnut/40" aria-hidden>
                    ?
                  </span>
                </span>
                {/* opened face */}
                <span className="flip-face flip-back bg-notebook absolute inset-0 grid place-items-center rounded-[4px] border border-walnut/15 p-1 text-center shadow-lg">
                  {slip.role && (
                    <span
                      className="font-hand leading-tight"
                      style={{ color: roleStyle(slip.role).color }}
                    >
                      <span className="block text-lg sm:text-2xl">{label}</span>
                      <span className="text-xs font-sans font-bold text-ink-soft">
                        {rules.roles[slip.role].points}
                      </span>
                    </span>
                  )}
                </span>
              </span>
            </span>
          </motion.div>
        );
      })}
    </div>
  );
}
