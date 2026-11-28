"use client";

import { useEffect, useMemo, useState } from "react";
import { useMounted } from "@/lib/use-mounted";
import type { PlayerStatsDto } from "@chor-police/database";
import { Avatar, TopBar } from "@/components/common";
import { Panel, Segmented } from "@/components/ui/controls";
import { useT } from "@/lib/i18n";
import { loadDeviceStats, type DeviceStats } from "@/lib/game/local-stats";
import { loadIdentity } from "@/lib/net/socket";
import { formatNumber } from "@/lib/utils";

type Sort = "points" | "wins" | "best";

function StatGrid({
  s,
}: {
  s: Omit<DeviceStats, "roleCounts"> & { roleCounts: DeviceStats["roleCounts"] };
}) {
  const { t, lang } = useT();
  const rate = s.gamesPlayed ? Math.round((s.gamesWon / s.gamesPlayed) * 100) : 0;
  const items: [string, string][] = [
    [t("stats.games"), formatNumber(s.gamesPlayed, lang)],
    [t("stats.won"), formatNumber(s.gamesWon, lang)],
    [t("stats.winRate"), `${formatNumber(rate, lang)}%`],
    [t("stats.rounds"), formatNumber(s.roundsPlayed, lang)],
    [t("stats.correct"), formatNumber(s.correctGuesses, lang)],
    [t("stats.incorrect"), formatNumber(s.incorrectGuesses, lang)],
    [t("stats.highest"), formatNumber(s.highestMatchScore, lang)],
    [t("stats.total"), formatNumber(s.totalPoints, lang)],
  ];
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {items.map(([k, v]) => (
          <div key={k} className="rounded-xl bg-walnut/5 p-2 text-center">
            <dt className="text-[11px] text-ink-soft">{k}</dt>
            <dd className="font-display text-lg font-bold text-ink">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-ink-soft">
        {t("stats.roles")}: 👑 {formatNumber(s.roleCounts.babu, lang)} · 👮{" "}
        {formatNumber(s.roleCounts.police, lang)} · 🗡️ {formatNumber(s.roleCounts.dakat, lang)} · 🦹{" "}
        {formatNumber(s.roleCounts.chor, lang)}
      </p>
    </div>
  );
}

export function Leaderboard() {
  const { t, lang } = useT();
  const [sort, setSort] = useState<Sort>("points");
  const [data, setData] = useState<{ available: boolean; entries: PlayerStatsDto[] } | null>(null);
  const [mine, setMine] = useState<PlayerStatsDto | null>(null);
  const mounted = useMounted();
  const device = useMemo<DeviceStats | null>(() => (mounted ? loadDeviceStats() : null), [mounted]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/leaderboard?sort=${sort}`)
      .then((r) => r.json())
      .then((d) => alive && setData(d))
      .catch(() => alive && setData({ available: false, entries: [] }));
    return () => {
      alive = false;
    };
  }, [sort]);

  useEffect(() => {
    const id = loadIdentity();
    if (!id) return;
    fetch("/api/me/stats", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(id),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.stats && setMine(d.stats))
      .catch(() => {});
  }, []);

  const metric = (e: PlayerStatsDto) =>
    sort === "wins" ? e.gamesWon : sort === "best" ? e.highestMatchScore : e.totalPoints;

  return (
    <main className="bg-classroom min-h-dvh">
      <TopBar back="/" title={t("leaderboard.title")} />
      <div className="safe-px safe-pb mx-auto max-w-md space-y-4 py-2">
        <Panel>
          <h2 className="mb-2 font-bold text-ink">{t("leaderboard.global")}</h2>
          <Segmented<Sort>
            label={t("leaderboard.global")}
            value={sort}
            onValueChange={setSort}
            options={[
              { value: "points", label: t("leaderboard.points") },
              { value: "wins", label: t("leaderboard.wins") },
              { value: "best", label: t("leaderboard.best") },
            ]}
          />
          <div className="mt-3" data-testid="global-leaderboard">
            {!data ? (
              <p className="text-sm text-ink-soft">{t("common.loading")}</p>
            ) : !data.available ? (
              <p className="text-sm text-ink-soft">{t("leaderboard.unavailable")}</p>
            ) : data.entries.length === 0 ? (
              <p className="text-sm text-ink-soft">{t("leaderboard.empty")}</p>
            ) : (
              <ol className="space-y-1.5">
                {data.entries.map((e, i) => (
                  <li
                    key={`${e.nickname}-${i}`}
                    className="flex items-center gap-3 rounded-xl bg-white/50 px-2 py-1.5"
                  >
                    <span className="w-6 text-center font-display font-bold text-walnut">
                      {formatNumber(i + 1, lang)}
                    </span>
                    <Avatar avatar={e.avatar} size={32} />
                    <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                      {e.nickname}
                    </span>
                    <span className="font-display font-bold text-ink">
                      {formatNumber(metric(e), lang)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Panel>
        {mine && (
          <Panel>
            <h2 className="mb-2 font-bold text-ink">{t("leaderboard.online")}</h2>
            <StatGrid s={mine} />
          </Panel>
        )}
        {device && (
          <Panel>
            <h2 className="mb-2 font-bold text-ink">{t("leaderboard.device")}</h2>
            <StatGrid s={device} />
          </Panel>
        )}
      </div>
    </main>
  );
}
