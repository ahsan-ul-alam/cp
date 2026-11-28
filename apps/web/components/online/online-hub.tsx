"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LogIn, Plus, RefreshCw, Users } from "lucide-react";
import { ROOM_CODE_REGEX, type PublicRoomListing } from "@chor-police/shared";
import { ProfileEditor, TopBar } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input, Panel, Switch } from "@/components/ui/controls";
import { hasKey, useT } from "@/lib/i18n";
import { useOnline } from "@/lib/stores/online";
import { useProfile } from "@/lib/stores/profile";
import { formatNumber } from "@/lib/utils";

export function ConnectionNotice() {
  const { t } = useT();
  const status = useOnline((s) => s.status);
  if (status === "connected" || status === "idle") return null;
  return (
    <p className="rounded-xl bg-walnut/10 p-3 text-center text-sm text-walnut-dark" role="status">
      {status === "offline"
        ? t("online.offline")
        : status === "reconnecting"
          ? t("online.reconnecting")
          : t("online.connecting")}
    </p>
  );
}

export function OnlineHub() {
  const { t, lang } = useT();
  const router = useRouter();
  const profile = useProfile();
  const online = useOnline();
  const [code, setCode] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listings, setListings] = useState<PublicRoomListing[]>([]);
  const connected = online.status === "connected";
  const nameOk = profile.name.trim().length > 0;

  const connect = online.connect;
  useEffect(() => {
    connect();
  }, [connect]);

  const listPublic = online.listPublic;
  const refresh = useCallback(async () => setListings(await listPublic()), [listPublic]);
  useEffect(() => {
    if (!connected) return;
    let alive = true;
    listPublic().then((l) => {
      if (alive) setListings(l);
    });
    return () => {
      alive = false;
    };
  }, [connected, listPublic]);

  const showError = (c: string) =>
    setError(hasKey(`error.${c}`) ? t(`error.${c}` as never) : t("error.generic"));

  const create = async () => {
    setBusy(true);
    setError(null);
    const r = await online.createRoom(
      { name: profile.name.trim(), avatar: profile.avatar },
      { isPublic },
    );
    setBusy(false);
    if (r.ok) router.push(`/room/${r.data.room.code}`);
    else showError(r.error.code);
  };

  const join = (c: string) => {
    const normalized = c.trim().toUpperCase();
    if (!ROOM_CODE_REGEX.test(normalized)) return showError("ROOM_NOT_FOUND");
    router.push(`/room/${normalized}`);
  };

  return (
    <main className="bg-classroom min-h-dvh">
      <TopBar back="/" title={t("online.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <ConnectionNotice />
        <Panel>
          <h2 className="mb-3 font-bold text-ink">{t("profile.title")}</h2>
          <ProfileEditor
            name={profile.name}
            avatar={profile.avatar}
            onChange={profile.setProfile}
          />
        </Panel>
        {error && (
          <p
            className="rounded-xl bg-danger/10 p-3 text-center text-sm font-semibold text-danger"
            role="alert"
          >
            {error}
          </p>
        )}
        <Panel className="space-y-3">
          <Switch
            id="hub-public"
            checked={isPublic}
            onCheckedChange={setIsPublic}
            label={t("online.publicRoom")}
          />
          <Button
            size="lg"
            className="w-full"
            disabled={!connected || !nameOk || busy}
            onClick={create}
            data-testid="create-room"
          >
            <Plus /> {t("online.create")}
          </Button>
        </Panel>
        <Panel className="space-y-2">
          <label htmlFor="join-code" className="text-sm font-semibold text-ink-soft">
            {t("online.code")}
          </label>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              join(code);
            }}
          >
            <Input
              id="join-code"
              data-testid="join-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 6))}
              placeholder={t("online.codePlaceholder")}
              autoCapitalize="characters"
              autoComplete="off"
              className="font-display text-lg tracking-[0.3em] uppercase"
            />
            <Button
              type="submit"
              variant="gold"
              disabled={!nameOk || code.length !== 6}
              data-testid="join-room"
            >
              <LogIn /> {t("online.join")}
            </Button>
          </form>
        </Panel>
        <Panel>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="font-bold text-ink">{t("online.public")}</h2>
            <Button
              size="sm"
              variant="ghost"
              onClick={refresh}
              disabled={!connected}
              aria-label={t("online.refresh")}
            >
              <RefreshCw />
            </Button>
          </div>
          {listings.length === 0 ? (
            <p className="text-sm text-ink-soft">{t("online.noPublic")}</p>
          ) : (
            <ul className="space-y-2">
              {listings.map((l) => (
                <li key={l.code}>
                  <button
                    onClick={() => join(l.code)}
                    disabled={!nameOk}
                    className="flex w-full items-center justify-between rounded-xl bg-white/60 px-3 py-2 text-left hover:bg-white disabled:opacity-50"
                  >
                    <span>
                      <span className="block font-semibold text-ink">{l.hostName}</span>
                      <span className="text-xs text-ink-soft">
                        {l.code} · {formatNumber(l.totalRounds, lang)} {t("settings.rounds")}
                      </span>
                    </span>
                    <span className="flex items-center gap-1 text-sm font-bold text-emerald">
                      <Users className="size-4" /> {formatNumber(l.playerCount, lang)}/
                      {formatNumber(4, lang)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </main>
  );
}
