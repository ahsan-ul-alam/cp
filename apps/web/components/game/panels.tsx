"use client";

import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import { Home, RotateCcw, Trophy } from "lucide-react";
import { Avatar, RoleChip } from "@/components/common";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import type { GameVM } from "@/lib/game/view-model";
import { cn, formatNumber } from "@/lib/utils";
import { AnimatedNumber, useCountdown } from "./hud";

export function RoundResultPanel({
  vm,
  onNext,
  reducedMotion,
}: {
  vm: GameVM;
  onNext: () => void;
  reducedMotion: boolean;
}) {
  const { t, lang } = useT();
  const r = vm.result!;
  const name = (id: string | null) => vm.seats.find((s) => s.id === id)?.name ?? "?";
  const secs = useCountdown(vm.deadline);
  const last = vm.round >= vm.totalRounds;
  const headline = r.correct
    ? t("result.caught")
    : r.timedOut
      ? t("result.timeout")
      : t("result.escaped");
  const rows = [...vm.seats].sort((a, b) => (r.points[b.id] ?? 0) - (r.points[a.id] ?? 0));

  return (
    <motion.section
      data-testid="round-result"
      data-outcome={r.correct ? "correct" : "incorrect"}
      initial={{ y: reducedMotion ? 0 : 80, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ type: "spring", stiffness: 160, damping: 20, delay: reducedMotion ? 0 : 0.5 }}
      className="paper-card absolute inset-x-2 bottom-2 z-30 mx-auto max-w-lg rounded-3xl p-4 pb-[max(1rem,var(--safe-bottom))] text-ink"
    >
      <motion.h2
        className={cn("text-center text-xl font-bold", r.correct ? "text-emerald" : "text-danger")}
        initial={{ scale: reducedMotion ? 1 : 0.6 }}
        animate={{ scale: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 12, delay: reducedMotion ? 0 : 0.7 }}
      >
        {r.correct ? "🚨 " : "🏃 "}
        {headline}
      </motion.h2>
      {!r.timedOut && (
        <p className="mt-1 text-center text-sm text-ink-soft">
          {t("result.accused", { police: name(r.policeId), target: name(r.targetId) })}
        </p>
      )}
      <ul className="mt-3 divide-y divide-walnut/10">
        {rows.map((s) => {
          const pts = r.points[s.id] ?? 0;
          return (
            <li key={s.id} className="flex items-center gap-3 py-2">
              <Avatar avatar={s.avatar} size={34} isBot={s.isBot} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-ink">
                  {s.isViewer && vm.mode !== "local" ? t("common.you") : s.name}
                </span>
                <RoleChip role={r.assignments[s.id]!} rules={vm.rules} mode={vm.roleLanguage} />
              </span>
              <span className="text-right">
                <span
                  className={cn(
                    "block font-display text-lg font-bold",
                    pts > 0 ? "text-emerald" : pts < 0 ? "text-danger" : "text-ink-soft",
                  )}
                >
                  {pts > 0 ? "+" : ""}
                  {formatNumber(pts, lang)}
                </span>
                <span className="block text-xs text-ink-soft">
                  {t("result.total")}: <AnimatedNumber value={vm.totals[s.id] ?? 0} lang={lang} />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex items-center justify-center gap-3">
        {vm.canAdvance ? (
          <Button
            data-testid="next-round"
            onClick={onNext}
            size="lg"
            className="w-full max-w-xs"
            variant={last ? "gold" : "primary"}
          >
            {last ? t("game.seeResults") : t("game.next")}
          </Button>
        ) : (
          <p className="text-sm text-ink-soft">
            {secs !== null ? t("game.nextIn", { n: formatNumber(secs, lang) }) : t("game.waitHost")}
          </p>
        )}
      </div>
    </motion.section>
  );
}

/** Lightweight canvas confetti (no library), stops itself after a few seconds. */
export function Confetti({ active }: { active: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!active) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
    };
    resize();
    const colors = ["#e0a526", "#2f7d5b", "#b3412f", "#4f7fa8", "#fbf7ee", "#d2709a"];
    const parts = Array.from({ length: 140 }, () => ({
      x: Math.random() * canvas.width,
      y: -Math.random() * canvas.height * 0.6,
      vx: (Math.random() - 0.5) * 2 * dpr,
      vy: (2 + Math.random() * 3) * dpr,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      w: (6 + Math.random() * 6) * dpr,
      h: (3 + Math.random() * 4) * dpr,
      c: colors[Math.floor(Math.random() * colors.length)]!,
    }));
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (const p of parts) {
        p.x += p.vx + Math.sin((now + p.y) / 400) * 0.6 * dpr;
        p.y += p.vy;
        p.r += p.vr;
        if (p.y > canvas.height + 20 && now - start < 3500) p.y = -20;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (now - start < 7000) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active]);
  return (
    <canvas ref={ref} className="pointer-events-none absolute inset-0 z-40 size-full" aria-hidden />
  );
}

export function WinnerScreen({
  vm,
  onRematch,
  onHome,
  reducedMotion,
}: {
  vm: GameVM;
  onRematch: () => void;
  onHome: () => void;
  reducedMotion: boolean;
}) {
  const { t, lang } = useT();
  const standings = vm.standings ?? [];
  const winners = standings.filter((s) => s.isWinner);
  const seat = (id: string) => vm.seats.find((s) => s.id === id);
  const viewerWon = winners.some((w) => w.playerId === vm.viewerId) && vm.mode !== "local";
  const title =
    winners.length > 1
      ? t("final.tie")
      : viewerWon
        ? t("final.youWin")
        : t("final.winner", { name: seat(winners[0]?.playerId ?? "")?.name ?? "" });

  return (
    <div
      className="absolute inset-0 z-40 overflow-y-auto bg-walnut-deep/80 backdrop-blur-sm"
      data-testid="final-results"
    >
      <Confetti active={!reducedMotion} />
      <div className="safe-px safe-pt safe-pb relative z-50 mx-auto flex min-h-full max-w-lg flex-col justify-center gap-4 py-6">
        <motion.div
          className="mx-auto grid size-24 place-items-center rounded-full bg-gold shadow-[0_0_60px_rgb(224_165_38/0.6)]"
          initial={{ scale: 0, rotate: -30 }}
          animate={
            reducedMotion
              ? { scale: 1, rotate: 0 }
              : { scale: [0, 1.2, 1], rotate: [-30, 10, 0], y: [0, -6, 0] }
          }
          transition={{ duration: 1.1, ease: "easeOut" }}
        >
          <Trophy className="size-12 text-walnut-deep" />
        </motion.div>
        <h2 className="text-center text-3xl font-bold text-gold-soft">{title}</h2>
        <section className="paper-card rounded-3xl p-4 text-ink">
          <h3 className="mb-2 text-center text-sm font-bold uppercase tracking-wider text-ink-soft">
            {t("final.title")}
          </h3>
          <ol className="space-y-2">
            {standings.map((s, i) => {
              const p = seat(s.playerId);
              if (!p) return null;
              return (
                <motion.li
                  key={s.playerId}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: reducedMotion ? 0 : 0.6 + i * 0.12 }}
                  className={cn(
                    "flex items-center gap-3 rounded-2xl p-2",
                    s.isWinner ? "bg-gold/25" : "bg-walnut/5",
                  )}
                >
                  <span className="w-6 text-center font-display text-lg font-bold text-walnut">
                    {formatNumber(s.rank, lang)}
                  </span>
                  <Avatar avatar={p.avatar} size={38} isBot={p.isBot} />
                  <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                    {p.isViewer && vm.mode !== "local" ? t("common.you") : p.name}
                  </span>
                  <span className="font-display text-xl font-bold text-ink">
                    {formatNumber(s.total, lang)}
                  </span>
                </motion.li>
              );
            })}
          </ol>
        </section>
        {vm.stats && (
          <section className="paper-card rounded-3xl p-4 text-ink">
            <h3 className="mb-2 text-center text-sm font-bold uppercase tracking-wider text-ink-soft">
              {t("final.stats")}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-ink-soft">
                    <th className="py-1 font-semibold" />
                    <th className="py-1 text-center font-semibold">{t("final.correct")}</th>
                    <th className="py-1 text-center font-semibold">{t("final.wrong")}</th>
                    <th className="py-1 text-center font-semibold">{t("final.escapes")}</th>
                    <th className="py-1 text-center font-semibold">{t("final.best")}</th>
                  </tr>
                </thead>
                <tbody>
                  {vm.stats.map((st) => (
                    <tr key={st.playerId} className="border-t border-walnut/10">
                      <td className="max-w-24 truncate py-1.5 font-semibold">
                        {seat(st.playerId)?.name}
                      </td>
                      <td className="text-center">{formatNumber(st.correctGuesses, lang)}</td>
                      <td className="text-center">{formatNumber(st.incorrectGuesses, lang)}</td>
                      <td className="text-center">{formatNumber(st.escapes, lang)}</td>
                      <td className="text-center">{formatNumber(st.bestRound, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <div className="flex gap-3">
          <Button variant="paper" size="lg" className="flex-1" onClick={onHome}>
            <Home /> {t("common.home")}
          </Button>
          {vm.canAdvance ? (
            <Button
              data-testid="play-again"
              variant="gold"
              size="lg"
              className="flex-1"
              onClick={onRematch}
            >
              <RotateCcw /> {vm.mode === "online" ? t("final.rematch") : t("final.playAgain")}
            </Button>
          ) : (
            <p className="flex flex-1 items-center justify-center text-center text-sm text-paper/80">
              {t("final.waitRematch")}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
