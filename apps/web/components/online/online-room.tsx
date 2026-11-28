"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { LogIn } from "lucide-react";
import { ProfileEditor, TopBar } from "@/components/common";
import { GameScreen } from "@/components/game/game-screen";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/controls";
import { playSound } from "@/lib/audio";
import { hasKey, useT } from "@/lib/i18n";
import { fromOnline, type GameActions } from "@/lib/game/view-model";
import { useProfileHydrated } from "@/lib/stores/hydration";
import { useOnline } from "@/lib/stores/online";
import { useProfile } from "@/lib/stores/profile";
import { LoadingScreen } from "@/components/loading-screen";
import { ConnectionNotice } from "./online-hub";
import { Lobby } from "./lobby";

export function OnlineRoom({ code }: { code: string }) {
  const { t } = useT();
  const router = useRouter();
  const profile = useProfile();
  const hydrated = useProfileHydrated();
  const online = useOnline();
  const [error, setError] = useState<string | null>(null);
  const [nameConfirmed, setNameConfirmed] = useState(false);
  const attempted = useRef(false);

  const connect = online.connect;
  useEffect(() => {
    connect();
  }, [connect]);

  const inRoom = online.room?.code === code && !!online.playerId;
  // Decide once, after hydration, whether this visitor must pick a nickname first.
  const [gateOpen, setGateOpen] = useState<boolean | null>(null);
  if (hydrated && gateOpen === null) setGateOpen(profile.name.trim().length === 0);
  const needsName = gateOpen === true && !nameConfirmed;
  const ready = hydrated && gateOpen !== null && !needsName && profile.name.trim().length > 0;

  // Enter the room (reclaim seat or join) once connected and a nickname exists.
  useEffect(() => {
    if (!ready || inRoom || online.status !== "connected" || attempted.current) return;
    attempted.current = true;
    void online.enterRoom(code, { name: profile.name.trim(), avatar: profile.avatar }).then((r) => {
      if (!r.ok) {
        const key = `error.${r.error.code}`;
        setError(hasKey(key) ? t(key as never) : t("error.generic"));
      } else playSound("join");
    });
  }, [ready, inRoom, online, code, profile.name, profile.avatar, t]);

  // Sounds for other people's arrivals.
  const signal = online.signal;
  useEffect(() => {
    if (signal?.value.kind === "joined") playSound("join");
  }, [signal]);

  const vm = useMemo(
    () =>
      online.room && online.playerId
        ? fromOnline(
            online.room,
            online.playerId,
            online.privateRole,
            online.clockOffset,
            online.stats,
          )
        : null,
    [online.room, online.playerId, online.privateRole, online.clockOffset, online.stats],
  );

  const fatal = online.fatal;
  if (fatal) {
    return (
      <Message
        title={t(
          fatal === "kicked"
            ? "error.kicked"
            : fatal === "closed"
              ? "error.roomClosed"
              : "error.replaced",
        )}
      >
        <Button
          data-testid="fatal-back"
          onClick={() => {
            online.reset();
            router.push("/online");
          }}
        >
          {t("common.back")}
        </Button>
      </Message>
    );
  }

  if (needsName) {
    return (
      <main className="bg-classroom min-h-dvh">
        <TopBar back="/online" title={code} />
        <div className="safe-px mx-auto max-w-md space-y-4 py-2">
          <Panel>
            <h2 className="mb-3 font-bold text-ink">{t("profile.title")}</h2>
            <ProfileEditor
              name={profile.name}
              avatar={profile.avatar}
              onChange={profile.setProfile}
            />
          </Panel>
          <Button
            size="lg"
            className="w-full"
            disabled={!profile.name.trim()}
            onClick={() => setNameConfirmed(true)}
          >
            <LogIn /> {t("online.join")}
          </Button>
        </div>
      </main>
    );
  }

  if (error) {
    return (
      <Message title={error}>
        <Button onClick={() => router.push("/online")}>{t("common.back")}</Button>
        <Button
          variant="paper"
          onClick={() => {
            setError(null);
            attempted.current = false;
            online.reset();
          }}
        >
          {t("common.retry")}
        </Button>
      </Message>
    );
  }

  if (!inRoom || !online.room || !online.playerId) {
    return (
      <LoadingScreen>
        <ConnectionNotice />
      </LoadingScreen>
    );
  }

  const room = online.room;
  const leave = async () => {
    await online.leave();
    router.push("/online");
  };

  if (room.status === "lobby" || !vm) {
    return (
      <Lobby
        room={room}
        playerId={online.playerId}
        onError={(c) =>
          setError(hasKey(`error.${c}`) ? t(`error.${c}` as never) : t("error.generic"))
        }
        onLeft={() => router.push("/online")}
      />
    );
  }

  const actions: GameActions = {
    reveal: () => void online.reveal(),
    guess: async (target) => (await online.guess(target)).ok,
    next: () => void online.next(),
    rematch: () => void online.rematch(),
    leave: () => void leave(),
  };

  return (
    <>
      <GameScreen vm={vm} actions={actions} onHome={() => void leave()} />
      {online.status !== "connected" && (
        <div className="fixed inset-x-0 top-16 z-[70] mx-auto w-fit">
          <ConnectionNotice />
        </div>
      )}
    </>
  );
}

function Message({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <main className="bg-classroom flex min-h-dvh flex-col">
      <TopBar back="/online" />
      <div className="safe-px mx-auto flex max-w-md flex-1 flex-col items-center justify-center gap-4 text-center">
        <p className="text-lg font-semibold text-walnut-dark" role="status">
          {title}
        </p>
        <div className="flex gap-2">{children}</div>
      </div>
    </main>
  );
}
