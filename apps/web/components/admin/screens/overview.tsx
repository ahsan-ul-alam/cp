"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { AdminInstanceOverview } from "@chor-police/shared";
import type { AnalyticsReport, ModeCounts } from "@chor-police/database";
import { errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime, fmtDay, fmtDuration, fmtNum, fmtRelative } from "@/lib/admin/format";
import { StackedBarChart, TimeSeriesChart } from "../charts";
import { DEFINITIONS, KpiCard, KpiGrid } from "../kpi";
import { useAdmin, useAdminEvent, useAdminTopics } from "../provider";
import { Badge, Card, CardBody, CardHeader, EmptyState, ErrorState, Notice, PageHeader, Table, Td, Th, Tr } from "../ui";

interface OverviewResponse {
  generatedAt: string;
  timezone: string;
  live: {
    configured: boolean;
    reason: string | null;
    instancesTotal: number;
    instancesReachable: number;
    onlinePlayers: number | null;
    sockets: number | null;
    playersInMatches: number | null;
    activeRooms: number | null;
    roomsByStatus: Record<"lobby" | "in-game" | "completed", number> | null;
    reconnectsLastHour: number | null;
  };
  historical: {
    totals: {
      guestIdentities: number;
      guestsWithProfile: number;
      playersWithMatches: number;
      registeredUsers: number | null;
      onlineMatches: number;
      onlineCompleted: number;
      onlineAbandoned: number;
      offlineMatches: number;
      onlineRounds: number;
      offlineRounds: number;
      offlineBrowsers: number;
    };
    today: {
      startDate: string;
      activePlayers: number;
      newPlayers: number;
      returningPlayers: number;
      matches: { online: ModeCounts; bots: ModeCounts; local: ModeCounts; all: { started: number; completed: number; abandoned: number; inProgress: number } };
      avgConcurrentPlayers: number | null;
      peakConcurrentPlayers: number | null;
      concurrencySamples: number;
      roundsPlayed: { online: number; offline: number };
    };
  };
  recentMatches: Array<{
    id: string;
    roomCode: string;
    status: string;
    endReason: string | null;
    roundsPlayed: number;
    totalRounds: number;
    startedAt: string;
    endedAt: string | null;
    winners: string[];
  }>;
}

export function OverviewScreen() {
  const { tz, live } = useAdmin();
  const q = useAdminQuery<OverviewResponse>("/api/admin/overview", { refreshMs: live === "live" ? 30_000 : 10_000 });
  const week = useAdminQuery<AnalyticsReport>("/api/admin/analytics?preset=7d", { refreshMs: 120_000 });

  // Live socket overviews, one per realtime instance.
  const [socketOverview, setSocketOverview] = useState<Record<string, AdminInstanceOverview>>({});
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);
  useAdminTopics(["overview"], live);
  useAdminEvent("admin:overview-updated", (o) => setSocketOverview((s) => ({ ...s, [o.instanceId]: o })));
  useAdminEvent("admin:match-completed", () => q.reload());

  const liveNumbers = useMemo(() => {
    // Ignore instances that stopped reporting (crashed / partitioned) for over a minute.
    const list = Object.values(socketOverview).filter((o) => clock - o.now < 60_000);
    if (live !== "live" || list.length === 0) {
      const l = q.data?.live;
      return l
        ? { online: l.onlinePlayers, sockets: l.sockets, rooms: l.activeRooms, inMatch: l.playersInMatches, source: "poll" as const }
        : null;
    }
    const sum = (f: (o: AdminInstanceOverview) => number) => list.reduce((a, o) => a + f(o), 0);
    return {
      online: sum((o) => o.onlinePlayers),
      sockets: sum((o) => o.sockets),
      rooms: sum((o) => o.activeRooms),
      inMatch: sum((o) => o.playersInMatches),
      source: "socket" as const,
    };
  }, [socketOverview, live, q.data, clock]);

  const h = q.data?.historical;
  const t = h?.today;
  const loading = q.loading && !q.data;
  const liveUnknown = q.data && q.data.live.instancesReachable === 0;

  return (
    <>
      <PageHeader
        title="Overview"
        description={
          <>
            Live state of the platform and today&apos;s activity ({q.data ? fmtDay(q.data.historical.today.startDate) : "…"}, {tz}).
            {q.updatedAt && <span className="text-(--a-text-3)"> Updated {fmtRelative(q.updatedAt)}.</span>}
          </>
        }
      />
      {q.error && !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={q.reload} /> : null}

      {q.data && !q.data.live.configured && (
        <Notice tone="warning" className="mb-4">
          Realtime monitoring is not configured ({q.data.live.reason}). Live counters are unavailable; historical figures
          below are unaffected.
        </Notice>
      )}
      {q.data?.live.configured && liveUnknown && (
        <Notice tone="critical" className="mb-4">
          No realtime instance is reachable ({q.data.live.instancesTotal} configured). Live counters show “—” (unknown),
          not zero.
        </Notice>
      )}

      <section aria-label="Live now" className="mb-6">
        <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-(--a-text-3) uppercase">Live now</h2>
        <KpiGrid>
          <KpiCard label="Online players" live={liveNumbers?.source === "socket"} loading={loading} value={fmtNum(liveNumbers?.online)} definition={DEFINITIONS.onlinePlayers} testId="kpi-online-players" />
          <KpiCard label="Active socket connections" loading={loading} value={fmtNum(liveNumbers?.sockets)} definition={DEFINITIONS.sockets} testId="kpi-sockets" />
          <KpiCard
            label="Active rooms"
            loading={loading}
            value={fmtNum(liveNumbers?.rooms)}
            definition={DEFINITIONS.activeRooms}
            testId="kpi-active-rooms"
            sub={
              q.data?.live.roomsByStatus
                ? `${q.data.live.roomsByStatus.lobby} lobby · ${q.data.live.roomsByStatus["in-game"]} in game · ${q.data.live.roomsByStatus.completed} finished`
                : undefined
            }
          />
          <KpiCard label="Players in matches" loading={loading} value={fmtNum(liveNumbers?.inMatch)} definition={DEFINITIONS.playersInMatches} testId="kpi-in-match" />
        </KpiGrid>
        {liveNumbers?.source === "socket" && Object.keys(socketOverview).length > 1 && (
          <p className="mt-2 text-[11.5px] text-(--a-text-3)">
            Live totals are summed across {Object.keys(socketOverview).length} instances; the periodic refresh de-duplicates
            players connected to more than one.
          </p>
        )}
      </section>

      <section aria-label="Today" className="mb-6">
        <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-(--a-text-3) uppercase">Today</h2>
        <KpiGrid>
          <KpiCard
            label="Games played today"
            loading={loading}
            value={fmtNum(t?.matches.all.started)}
            definition={DEFINITIONS.gamesToday}
            testId="kpi-games-today"
            sub={t ? `${t.matches.online.started} online · ${t.matches.bots.started} bots · ${t.matches.local.started} local` : undefined}
          />
          <KpiCard label="Completed matches" loading={loading} value={fmtNum(t?.matches.all.completed)} definition={DEFINITIONS.completed} testId="kpi-completed" />
          <KpiCard
            label="Abandoned matches"
            loading={loading}
            value={fmtNum(t?.matches.all.abandoned)}
            definition={DEFINITIONS.abandoned}
            testId="kpi-abandoned"
            sub={t && t.matches.all.inProgress > 0 ? `${t.matches.all.inProgress} still in progress` : undefined}
          />
          <KpiCard label="Rounds played" loading={loading} value={fmtNum(t ? t.roundsPlayed.online + t.roundsPlayed.offline : null)} definition={DEFINITIONS.rounds} sub={t ? `${t.roundsPlayed.online} online · ${t.roundsPlayed.offline} offline` : undefined} />
          <KpiCard label="Active players" loading={loading} value={fmtNum(t?.activePlayers)} definition={DEFINITIONS.activePlayers} />
          <KpiCard label="New players" loading={loading} value={fmtNum(t?.newPlayers)} definition={DEFINITIONS.newPlayers} testId="kpi-new-players" />
          <KpiCard label="Returning players" loading={loading} value={fmtNum(t?.returningPlayers)} definition={DEFINITIONS.returning} />
          <KpiCard
            label="Average match duration"
            loading={loading}
            value={fmtDuration(t?.matches.online.avgDurationSec)}
            definition={DEFINITIONS.avgDuration}
            sub={t?.matches.bots.avgDurationSec != null ? `Bots: ${fmtDuration(t.matches.bots.avgDurationSec)}` : "Online matches"}
          />
          <KpiCard
            label="Average concurrent players"
            loading={loading}
            value={t?.avgConcurrentPlayers != null ? t.avgConcurrentPlayers.toFixed(1) : "—"}
            definition={DEFINITIONS.avgConcurrent}
            sub={t?.peakConcurrentPlayers != null ? `Peak ${t.peakConcurrentPlayers}` : t?.concurrencySamples === 0 ? "No samples yet" : undefined}
          />
        </KpiGrid>
      </section>

      <section aria-label="All time" className="mb-6">
        <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-(--a-text-3) uppercase">All time</h2>
        <KpiGrid>
          <KpiCard label="Unique guest identities" loading={loading} value={fmtNum(h?.totals.guestIdentities)} definition={DEFINITIONS.totalGuests} testId="kpi-total-guests" sub={h ? `${fmtNum(h.totals.playersWithMatches)} have finished a match` : undefined} />
          <KpiCard label="Registered users" loading={loading} muted value="Not available" definition={DEFINITIONS.registered} sub="Registration not implemented" />
          <KpiCard label="Online matches" loading={loading} value={fmtNum(h?.totals.onlineMatches)} sub={h ? `${fmtNum(h.totals.onlineCompleted)} completed · ${fmtNum(h.totals.onlineAbandoned)} abandoned` : undefined} />
          <KpiCard label="Bot & local matches" loading={loading} value={fmtNum(h?.totals.offlineMatches)} definition={DEFINITIONS.offlineBrowsers} sub={h ? `from ${fmtNum(h.totals.offlineBrowsers)} browsers (telemetry)` : undefined} />
        </KpiGrid>
      </section>

      <div className="mb-6 grid gap-4 xl:grid-cols-2">
        <Card>
          <CardBody>
            {week.data ? (
              <TimeSeriesChart
                title="Active players — last 7 days"
                definition={DEFINITIONS.activePlayers}
                data={week.data.daily}
                xKey="date"
                xFormat={fmtDay}
                series={[
                  { key: "activePlayers", label: "Active players", color: "--a-series-1" },
                  { key: "newPlayers", label: "New players", color: "--a-series-2" },
                ]}
              />
            ) : week.error ? (
              <ErrorState message={errorMessage(week.error)} onRetry={week.reload} />
            ) : (
              <div className="admin-skeleton h-64" />
            )}
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            {week.data ? (
              <StackedBarChart
                title="Matches started by mode — last 7 days"
                definition="Online: observed by the server. Bots/local: browser telemetry (may undercount)."
                data={week.data.daily}
                xKey="date"
                xFormat={fmtDay}
                series={[
                  { key: "onlineStarted", label: "Online", color: "--a-series-1" },
                  { key: "botMatches", label: "Bots", color: "--a-series-2" },
                  { key: "localMatches", label: "Local", color: "--a-series-3" },
                ]}
              />
            ) : (
              <div className="admin-skeleton h-64" />
            )}
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader title="Recently finished online matches" actions={<Link className="text-[12.5px] text-(--a-accent) hover:underline" href="/admin/rooms">Live rooms →</Link>} />
        {q.data && q.data.recentMatches.length === 0 ? (
          <EmptyState title="No finished online matches yet" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Room</Th>
                <Th>Result</Th>
                <Th className="text-right">Rounds</Th>
                <Th>Started</Th>
                <Th>Ended</Th>
                <Th>Winner(s)</Th>
              </tr>
            </thead>
            <tbody>
              {(q.data?.recentMatches ?? []).map((m) => (
                <Tr key={m.id}>
                  <Td>
                    <Link href={`/admin/rooms/${m.roomCode}`} className="font-mono text-(--a-accent) hover:underline">
                      {m.roomCode}
                    </Link>
                  </Td>
                  <Td>
                    {m.status === "COMPLETED" ? (
                      <Badge tone="good">Completed</Badge>
                    ) : (
                      <Badge tone="warning">Abandoned{m.endReason ? ` · ${m.endReason}` : ""}</Badge>
                    )}
                  </Td>
                  <Td className="tabular text-right">
                    {m.roundsPlayed}/{m.totalRounds}
                  </Td>
                  <Td className="whitespace-nowrap">{fmtDateTime(m.startedAt, tz)}</Td>
                  <Td className="whitespace-nowrap">{fmtDateTime(m.endedAt, tz)}</Td>
                  <Td>{m.winners.join(", ") || "—"}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
