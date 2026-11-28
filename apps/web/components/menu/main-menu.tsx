"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { BookOpen, Bot, Globe, Settings, Smartphone, Trophy } from "lucide-react";
import { Logo, TopBar } from "@/components/common";
import { useT, type TKey } from "@/lib/i18n";
import { playSound } from "@/lib/audio";
import { cn } from "@/lib/utils";

const MODES: {
  href: string;
  title: TKey;
  sub: TKey;
  icon: typeof Globe;
  tone: string;
  testId: string;
}[] = [
  {
    href: "/online",
    title: "menu.online",
    sub: "menu.online.sub",
    icon: Globe,
    tone: "bg-emerald text-paper",
    testId: "menu-online",
  },
  {
    href: "/play/bots",
    title: "menu.bots",
    sub: "menu.bots.sub",
    icon: Bot,
    tone: "bg-gold text-walnut-deep",
    testId: "menu-bots",
  },
  {
    href: "/play/local",
    title: "menu.local",
    sub: "menu.local.sub",
    icon: Smartphone,
    tone: "bg-sky text-paper",
    testId: "menu-local",
  },
];

const LINKS: { href: string; title: TKey; icon: typeof Globe }[] = [
  { href: "/how-to-play", title: "menu.howto", icon: BookOpen },
  { href: "/leaderboard", title: "menu.leaderboard", icon: Trophy },
  { href: "/settings", title: "menu.settings", icon: Settings },
];

/** Four folded slips drifting behind the logo. */
function FloatingSlips() {
  const slips = [
    { x: "8%", y: "18%", r: -18, d: 0 },
    { x: "82%", y: "12%", r: 14, d: 0.6 },
    { x: "12%", y: "78%", r: 22, d: 1.1 },
    { x: "86%", y: "70%", r: -10, d: 1.6 },
  ];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {slips.map((s, i) => (
        <motion.div
          key={i}
          className="paper-card absolute h-10 w-16 rounded-[3px] border border-walnut/10 sm:h-14 sm:w-24"
          style={{ left: s.x, top: s.y, rotate: s.r }}
          animate={{ y: [0, -10, 0], rotate: [s.r, s.r + 6, s.r] }}
          transition={{ duration: 5, repeat: Infinity, delay: s.d, ease: "easeInOut" }}
        >
          <div className="absolute inset-x-0 top-1/2 h-px bg-walnut/15" />
        </motion.div>
      ))}
    </div>
  );
}

export function MainMenu() {
  const { t } = useT();
  return (
    <main className="bg-classroom relative flex min-h-dvh flex-col">
      <FloatingSlips />
      <TopBar />
      <div className="safe-px safe-pb relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-7 py-4">
        <div className="space-y-3">
          <Logo preload />
          <p className="text-shadow-soft text-center text-base font-medium text-walnut-dark/90">
            {t("app.tagline")}
          </p>
        </div>
        <nav className="space-y-3">
          {MODES.map((m, i) => (
            <motion.div
              key={m.href}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15 + i * 0.08 }}
            >
              <Link
                href={m.href}
                data-testid={m.testId}
                onClick={() => playSound("click")}
                className="paper-card group flex items-center gap-4 rounded-2xl border border-walnut/10 p-3.5 transition-transform hover:-translate-y-0.5 active:translate-y-0"
              >
                <span
                  className={cn(
                    "grid size-12 shrink-0 place-items-center rounded-xl shadow-inner",
                    m.tone,
                  )}
                >
                  <m.icon className="size-6" />
                </span>
                <span className="min-w-0">
                  <span className="block text-lg font-bold text-ink">{t(m.title)}</span>
                  <span className="block text-sm text-ink-soft">{t(m.sub)}</span>
                </span>
              </Link>
            </motion.div>
          ))}
        </nav>
        <nav className="grid grid-cols-3 gap-2">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={() => playSound("click")}
              className="flex flex-col items-center gap-1 rounded-xl bg-walnut/10 px-2 py-3 text-center text-xs font-semibold text-walnut-dark transition-colors hover:bg-walnut/20"
            >
              <l.icon className="size-5" />
              {t(l.title)}
            </Link>
          ))}
        </nav>
      </div>
    </main>
  );
}
