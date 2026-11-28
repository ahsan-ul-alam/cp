"use client";

import Image from "next/image";
import Link from "next/link";
import { motion } from "motion/react";
import { ArrowLeft, Bot, Crown, Languages, Volume2, VolumeX, WifiOff } from "lucide-react";
import { roleName, type RoleId, type ScoringRules } from "@chor-police/game-engine";
import { AVATARS, avatarById, NICKNAME_MAX, type AvatarId } from "@chor-police/shared";
import { useT } from "@/lib/i18n";
import { playSound } from "@/lib/audio";
import { useSettings } from "@/lib/stores/settings";
import { cn } from "@/lib/utils";
import { Input, Label } from "./ui/controls";

export function Avatar({
  avatar,
  size = 48,
  className,
  isBot,
  isHost,
  offline,
}: {
  avatar: string;
  size?: number;
  className?: string;
  isBot?: boolean;
  isHost?: boolean;
  offline?: boolean;
}) {
  const a = avatarById(avatar);
  return (
    <span
      className={cn(
        "relative inline-grid shrink-0 place-items-center rounded-full border-2 border-paper shadow-md",
        className,
      )}
      style={{
        width: size,
        height: size,
        background: `radial-gradient(circle at 35% 30%, #fff8, transparent 60%), ${a.color}`,
      }}
      aria-hidden
    >
      <span style={{ fontSize: size * 0.52, lineHeight: 1 }}>{a.emoji}</span>
      {isHost && (
        <Crown className="absolute -top-2 -right-1 size-4 rotate-12 fill-gold text-walnut-dark drop-shadow" />
      )}
      {isBot && (
        <Bot className="absolute -bottom-1 -right-1 size-4 rounded-full bg-paper p-0.5 text-walnut" />
      )}
      {offline && (
        <WifiOff className="absolute -bottom-1 -left-1 size-4 rounded-full bg-danger p-0.5 text-paper" />
      )}
    </span>
  );
}

/** Official horizontal logo (public/brand/logo-horizontal.png, 1672×941). */
const LOGO_W = 1672;
const LOGO_H = 941;

export function Logo({
  size = "lg",
  preload = false,
}: {
  size?: "sm" | "md" | "lg";
  preload?: boolean;
}) {
  // Rendered widths (CSS px); next/image serves a resized WebP/AVIF instead of the 1.3 MB source.
  const width = { sm: 180, md: 260, lg: 420 }[size];
  return (
    <div className="flex flex-col items-center text-center">
      <motion.div
        initial={{ scale: 0.85, y: -10, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 140, damping: 13 }}
        style={{ width: `min(${width}px, 88vw)` }}
      >
        <Image
          src="/brand/logo-horizontal.png"
          alt="চোর পুলিশ — Chor Police"
          width={LOGO_W}
          height={LOGO_H}
          sizes={`(max-width: ${Math.round(width / 0.88)}px) 88vw, ${width}px`}
          preload={preload}
          className="h-auto w-full drop-shadow-[0_10px_18px_rgb(58_36_20/0.35)]"
          draggable={false}
        />
      </motion.div>
    </div>
  );
}

export function TopBar({ back, title, dark }: { back?: string; title?: string; dark?: boolean }) {
  const { t, lang } = useT();
  const muted = useSettings((s) => s.muted);
  const set = useSettings((s) => s.set);
  const iconBtn = cn(
    "grid size-10 place-items-center rounded-full transition-colors",
    dark
      ? "bg-white/10 text-paper hover:bg-white/20"
      : "bg-walnut/10 text-walnut-dark hover:bg-walnut/20",
  );
  return (
    <header className="safe-px safe-pt flex items-center gap-2 pb-2">
      {back ? (
        <Link
          href={back}
          className={iconBtn}
          aria-label={t("common.back")}
          onClick={() => playSound("click")}
        >
          <ArrowLeft className="size-5" />
        </Link>
      ) : (
        <span className="size-10" />
      )}
      <h1
        className={cn(
          "min-w-0 flex-1 truncate text-center text-lg font-bold",
          dark ? "text-paper" : "text-walnut-dark",
        )}
      >
        {title}
      </h1>
      <button
        className={iconBtn}
        onClick={() => {
          playSound("click");
          set({ language: lang === "bn" ? "en" : "bn" });
        }}
      >
        {/* Accessible name = visible text + purpose ("EN Language"), for voice-control users. */}
        <span className="flex items-center text-xs font-bold">
          <Languages className="mr-0.5 size-3.5" aria-hidden />
          <span lang={lang === "bn" ? "en" : "bn"}>{lang === "bn" ? "EN" : "বাং"}</span>
          <span className="sr-only"> {t("common.language")}</span>
        </span>
      </button>
      <button
        className={iconBtn}
        aria-label={t("common.sound")}
        aria-pressed={!muted}
        onClick={() => {
          set({ muted: !muted });
          if (muted) setTimeout(() => playSound("click"), 30);
        }}
      >
        {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
      </button>
    </header>
  );
}

export function ProfileEditor({
  name,
  avatar,
  onChange,
  idPrefix = "profile",
}: {
  name: string;
  avatar: AvatarId;
  onChange: (p: { name?: string; avatar?: AvatarId }) => void;
  idPrefix?: string;
}) {
  const { t } = useT();
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-name`}>{t("profile.name")}</Label>
        <Input
          id={`${idPrefix}-name`}
          value={name}
          maxLength={NICKNAME_MAX}
          placeholder={t("profile.namePlaceholder")}
          autoComplete="nickname"
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <span className="text-sm font-semibold text-ink-soft">{t("profile.avatar")}</span>
        <div className="grid grid-cols-6 gap-2" role="radiogroup" aria-label={t("profile.avatar")}>
          {AVATARS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={avatar === a.id}
              aria-label={a.id}
              onClick={() => {
                playSound("select");
                onChange({ avatar: a.id });
              }}
              className={cn(
                "grid aspect-square place-items-center rounded-full transition-transform",
                avatar === a.id
                  ? "scale-110 ring-3 ring-emerald ring-offset-2 ring-offset-paper"
                  : "opacity-80 hover:opacity-100",
              )}
            >
              <Avatar avatar={a.id} size={44} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const ROLE_STYLE: Record<RoleId, { emoji: string; color: string }> = {
  // Darkened from #b8862d so white chip text meets WCAG AA (≥ 4.5:1).
  babu: { emoji: "👑", color: "#8a6114" },
  police: { emoji: "👮", color: "#2f5f8f" },
  dakat: { emoji: "🗡️", color: "#7a3b2e" },
  chor: { emoji: "🦹", color: "#3c3a36" },
};

export function roleStyle(role: RoleId) {
  return ROLE_STYLE[role];
}

/** Role display name honouring room language preference ("both" → "বাবু · Babu"). */
export function roleLabel(
  rules: ScoringRules,
  role: RoleId,
  mode: "bn" | "en" | "both",
  uiLang: "bn" | "en",
): string {
  if (mode === "both") {
    const primary = roleName(rules, role, uiLang);
    const secondary = roleName(rules, role, uiLang === "bn" ? "en" : "bn");
    return primary === secondary ? primary : `${primary} · ${secondary}`;
  }
  return roleName(rules, role, mode);
}

export function RoleChip({
  role,
  rules,
  mode,
  className,
}: {
  role: RoleId;
  rules: ScoringRules;
  mode: "bn" | "en" | "both";
  className?: string;
}) {
  const { lang } = useT();
  const s = ROLE_STYLE[role];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold text-paper",
        className,
      )}
      style={{ backgroundColor: s.color }}
    >
      <span aria-hidden>{s.emoji}</span>
      {roleLabel(rules, role, mode, lang)}
    </span>
  );
}
