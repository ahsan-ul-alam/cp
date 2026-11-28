"use client";

import { motion } from "motion/react";
import { useState } from "react";
import { Check, Copy, LogOut, Play, Settings2, Share2, UserX, Wifi, WifiOff } from "lucide-react";
import { PLAYER_COUNT } from "@chor-police/game-engine";
import type { RoomView } from "@chor-police/shared";
import { Avatar, Logo, TopBar } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Dialog, Panel } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { playSound } from "@/lib/audio";
import { useOnline } from "@/lib/stores/online";
import { cn, formatNumber } from "@/lib/utils";
import { RoomSettingsEditor } from "./room-settings";

export function Lobby({
  room,
  playerId,
  onError,
  onLeft,
}: {
  room: RoomView;
  playerId: string;
  onError: (code: string) => void;
  onLeft: () => void;
}) {
  const { t, lang } = useT();
  const online = useOnline();
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isHost = room.hostId === playerId;
  const me = room.players.find((p) => p.id === playerId);
  const full = room.players.length === PLAYER_COUNT;
  const allReady = room.players.every((p) => p.isReady && p.connected);
  const invite = typeof window !== "undefined" ? `${window.location.origin}/room/${room.code}` : "";

  const copy = async (what: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(what === "code" ? room.code : invite);
      setCopied(what);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard may be blocked */
    }
  };

  const share = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: t("app.title"), text: t("app.tagline"), url: invite });
      } catch {
        /* cancelled */
      }
    } else void copy("link");
  };

  const act = async (p: Promise<{ ok: boolean; error?: { code: string } }>) => {
    const r = await p;
    if (!r.ok && r.error) onError(r.error.code);
  };

  return (
    <main className="bg-classroom min-h-dvh" data-testid="lobby">
      <TopBar back="/online" title={t("lobby.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <Logo size="sm" />
        <Panel className="text-center">
          <p className="text-xs font-semibold uppercase tracking-widest text-ink-soft">
            {t("online.code")}
          </p>
          <button
            onClick={() => copy("code")}
            className="mt-1 font-display text-4xl font-extrabold tracking-[0.3em] text-walnut-dark"
            data-testid="room-code"
          >
            {room.code}
            <span className="sr-only">
              {" "}
              — {copied === "code" ? t("common.copied") : t("common.copy")}
            </span>
          </button>
          <div className="mt-3 flex justify-center gap-2">
            <Button size="sm" variant="paper" onClick={() => copy("link")}>
              {copied === "link" ? <Check /> : <Copy />}{" "}
              {copied === "link" ? t("common.copied") : t("lobby.copyInvite")}
            </Button>
            <Button size="sm" variant="paper" onClick={share}>
              <Share2 /> {t("lobby.share")}
            </Button>
          </div>
        </Panel>

        <Panel>
          <p className="mb-3 text-sm font-semibold text-ink-soft" aria-live="polite">
            {t("lobby.waiting", { n: formatNumber(room.players.length, lang) })}
          </p>
          <ul className="grid grid-cols-2 gap-3">
            {Array.from({ length: PLAYER_COUNT }, (_, seat) => {
              const p = room.players.find((x) => x.seat === seat);
              if (!p) {
                return (
                  <li
                    key={seat}
                    className="flex aspect-[4/3] flex-col items-center justify-center rounded-2xl border-2 border-dashed border-walnut/20 text-sm text-ink-soft/60"
                  >
                    {t("lobby.emptySeat")}
                  </li>
                );
              }
              return (
                <motion.li
                  key={p.id}
                  layout
                  initial={{ scale: 0.8, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  className={cn(
                    "relative flex aspect-[4/3] flex-col items-center justify-center gap-1 rounded-2xl border-2 bg-white/60 p-2",
                    p.isReady ? "border-emerald" : "border-walnut/15",
                  )}
                  data-testid="lobby-player"
                >
                  <Avatar avatar={p.avatar} size={48} isHost={p.isHost} offline={!p.connected} />
                  <span className="max-w-full truncate text-sm font-bold text-ink">
                    {p.name}
                    {p.id === playerId && ` (${t("common.you")})`}
                  </span>
                  <span
                    className={cn(
                      "flex items-center gap-1 text-xs font-semibold",
                      p.isReady ? "text-emerald" : "text-ink-soft",
                    )}
                  >
                    {p.connected ? (
                      <Wifi className="size-3" />
                    ) : (
                      <WifiOff className="size-3 text-danger" />
                    )}
                    {p.isHost
                      ? t("lobby.host")
                      : p.isReady
                        ? t("lobby.ready")
                        : t("lobby.notReady")}
                  </span>
                  {isHost && p.id !== playerId && (
                    <button
                      className="absolute right-1.5 top-1.5 rounded-full p-1 text-ink-soft hover:bg-danger/10 hover:text-danger"
                      aria-label={t("lobby.kick")}
                      onClick={() => act(online.kick(p.id))}
                    >
                      <UserX className="size-4" />
                    </button>
                  )}
                </motion.li>
              );
            })}
          </ul>
        </Panel>

        <div className="space-y-2">
          {isHost ? (
            <>
              <Button
                size="lg"
                variant="gold"
                className="w-full"
                disabled={!full || !allReady}
                data-testid="start-game"
                onClick={() => {
                  playSound("start");
                  void act(online.start());
                }}
              >
                <Play /> {t("lobby.start")}
              </Button>
              {(!full || !allReady) && (
                <p className="text-center text-xs text-ink-soft">
                  {!full ? t("lobby.needFour") : t("lobby.needReady")}
                </p>
              )}
            </>
          ) : (
            <>
              <Button
                size="lg"
                variant={me?.isReady ? "paper" : "primary"}
                className="w-full"
                data-testid="ready-toggle"
                onClick={() => act(online.setReady(!me?.isReady))}
              >
                {me?.isReady ? t("lobby.cancelReady") : t("lobby.imReady")}
              </Button>
              <p className="text-center text-xs text-ink-soft">{t("lobby.hostWillStart")}</p>
            </>
          )}
          <div className="flex gap-2">
            <Button
              variant="paper"
              className="flex-1"
              onClick={() => setSettingsOpen(true)}
              data-testid="open-room-settings"
            >
              <Settings2 /> {t("lobby.settings")}
            </Button>
            <Button
              variant="paper"
              className="flex-1"
              onClick={async () => {
                await online.leave();
                onLeft();
              }}
            >
              <LogOut /> {t("lobby.leave")}
            </Button>
          </div>
        </div>
      </div>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen} title={t("lobby.settings")}>
        <RoomSettingsEditor
          settings={room.settings}
          editable={isHost && room.status === "lobby"}
          onChange={(patch) => act(online.updateSettings(patch))}
        />
      </Dialog>
    </main>
  );
}
