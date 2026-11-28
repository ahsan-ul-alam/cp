"use client";

import Link from "next/link";
import { useState } from "react";
import type { AnalyticsReport, ModeCounts } from "@chor-police/database";
import { errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDay, fmtDuration, fmtNum, fmtPct } from "@/lib/admin/format";
import { ShareBars, StackedBarChart, TimeSeriesChart } from "../charts";
import { DEFINITIONS, KpiCard, KpiGrid } from "../kpi";
import { useAdmin } from "../provider";
import { Badge, Button, Card, CardBody, CardHeader, ErrorState, Input, Notice, PageHeader, Segmented, Select, Skeleton, Table, Td, Th, Tr } from "../ui";
import { AvatarChip } from "./players";

type Preset = "today" | "yesterday" | "7d" | "30d" | "custom";

interface LeaderRow {
  rank: number;
  guestId: string;
  nickname: string;
  avatar: string;
  public: boolean;
  status: string;
  gamesPlayed: number;
  gamesWon: number;
  winRate: number;
  roundsPlayed: number;
  totalPoints: number;
  highestMatchScore: number;
  guessAccuracy: number | null;
}

function ModeTable({ online, bots, local }: { online: ModeCounts; bots: ModeCounts; local: ModeCounts }) {
  const rows: [string, ModeCounts, string][] = [
    ["Online multiplayer", online, "Observed by the server"],
    ["Play with bots", bots, "Browser telemetry"],
    ["Local pass-and-play", local, "Browser telemetry"],
  ];
  return (
    <Table>
      <thead>
        <tr>
          <Th>Mode</Th>
          <Th className="text-right">Started</Th>
          <Th className="text-right">Completed</Th>
          <Th className="text-right">Abandoned</Th>
          <Th className="text-right" title="Online: still being played. Bots/local: no end event received yet (still playing, closed before it could report, or offline).">
            In progress / unreported
          </Th>
          <Th className="text-right">Completion</Th>
          <Th className="text-right">Avg duration</Th>
          <Th className="text-right">Rounds / match</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, m, src]) => (
          <Tr key={label}>
            <Td>
              <div className="font-medium">{label}</div>
              <div className="text-[11px] text-(--a-text-3)">{src}</div>
            </Td>
            <Td className="tabular text-right">{fmtNum(m.started)}</Td>
            <Td className="tabular text-right">{fmtNum(m.completed)}</Td>
            <Td className="tabular text-right">{fmtNum(m.abandoned)}</Td>
            <Td className="tabular text-right">{fmtNum(m.inProgress)}</Td>
            <Td className="tabular text-right">{m.started > 0 ? fmtPct(m.completed / m.started, 0) : "—"}</Td>
            <Td className="tabular text-right">{fmtDuration(m.avgDurationSec)}</Td>
            <Td className="tabular text-right">{m.avgRounds ?? "—"}</Td>
          </Tr>
        ))}
      </tbody>
    </Table>
  );
}

export function AnalyticsScreen() {
  const { tz } = useAdmin();
  const [preset, setPreset] = useState<Preset>("7d");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [applied, setApplied] = useState<{ start: string; end: string } | null>(null);
  const [lbSort, setLbSort] = useState("points");

  const url =
    preset === "custom"
      ? applied
        ? `/api/admin/analytics?preset=custom&start=${applied.start}&end=${applied.end}`
        : null
      : `/api/admin/analytics?preset=${preset}`;
  const q = useAdminQuery<AnalyticsReport>(url, { refreshMs: 120_000 });
  const lb = useAdminQuery<{ rows: LeaderRow[] }>(`/api/admin/leaderboard?sort=${lbSort}&limit=20`);
  const r = q.data;

  return (
    <>
      <PageHeader
        title="Analytics"
        description={`Server-side aggregates over indexed time ranges. Dates are calendar days in ${tz}; timestamps are stored in UTC.`}
      />

      <div className="mb-5 flex flex-wrap items-end gap-2" data-testid="analytics-filters">
        <Segmented<Preset>
          label="Date range"
          value={preset}
          onChange={setPreset}
          options={[
            { value: "today", label: "Today" },
            { value: "yesterday", label: "Yesterday" },
            { value: "7d", label: "Last 7 days" },
            { value: "30d", label: "Last 30 days" },
            { value: "custom", label: "Custom" },
          ]}
        />
        {preset === "custom" && (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (start && end) setApplied({ start, end });
            }}
          >
            <Input type="date" aria-label="Start date" className="w-40" value={start} onChange={(e) => setStart(e.target.value)} required />
            <span className="pb-2 text-(--a-text-3)">to</span>
            <Input type="date" aria-label="End date" className="w-40" value={end} onChange={(e) => setEnd(e.target.value)} required />
            <Button type="submit" variant="primary" size="sm">Apply</Button>
          </form>
        )}
        {r && (
          <span className="ml-auto text-[12px] text-(--a-text-3)" data-testid="analytics-range">
            {r.range.startDate === r.range.endDate ? fmtDay(r.range.startDate) : `${fmtDay(r.range.startDate)} – ${fmtDay(r.range.endDate)}`}
          </span>
        )}
      </div>

      {preset === "custom" && !applied && <Notice className="mb-4">Choose a start and end date, then Apply.</Notice>}
      {q.error && <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />}
      {q.loading && !r && url && (
        <div className="grid gap-3 md:grid-cols-4">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}
        </div>
      )}

      {r && (
        <div className={q.refreshing ? "opacity-70 transition-opacity" : undefined}>
          <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-(--a-text-3) uppercase">Players</h2>
          <KpiGrid className="mb-6">
            <KpiCard label="Daily active (DAU)" value={fmtNum(r.players.dau)} definition={DEFINITIONS.dau} testId="kpi-dau" />
            <KpiCard label="Weekly active (WAU)" value={fmtNum(r.players.wau)} definition={DEFINITIONS.dau} />
            <KpiCard label="Monthly active (MAU)" value={fmtNum(r.players.mau)} definition={DEFINITIONS.dau} />
            <KpiCard label="Active in period" value={fmtNum(r.players.activeInRange)} definition={DEFINITIONS.activePlayers} sub={`${fmtNum(r.players.matchParticipants)} played an online match`} />
            <KpiCard label="New guest identities" value={fmtNum(r.players.newInRange)} definition={DEFINITIONS.newPlayers} testId="kpi-new-range" />
            <KpiCard label="Returning guest identities" value={fmtNum(r.players.returningInRange)} definition={DEFINITIONS.returning} />
            <KpiCard label="Matches per player" value={r.matchesPerPlayer ?? "—"} definition={DEFINITIONS.matchesPerPlayer} sub="Online" />
            <KpiCard
              label="Concurrent players"
              value={r.concurrency.avg != null ? r.concurrency.avg.toFixed(1) : "—"}
              definition={DEFINITIONS.avgConcurrent}
              sub={r.concurrency.peak != null ? `Average · peak ${r.concurrency.peak}` : "No samples in period"}
            />
          </KpiGrid>

          <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-(--a-text-3) uppercase">Matches</h2>
          <KpiGrid className="mb-4">
            <KpiCard label="Matches started" value={fmtNum(r.matches.all.started)} definition={DEFINITIONS.gamesToday} testId="kpi-started-range" />
            <KpiCard label="Completed" value={fmtNum(r.matches.all.completed)} definition={DEFINITIONS.completed} testId="kpi-completed-range" />
            <KpiCard label="Abandoned" value={fmtNum(r.matches.all.abandoned)} definition={DEFINITIONS.abandoned} testId="kpi-abandoned-range" />
            <KpiCard label="Rounds played" value={fmtNum(r.roundsPlayed.online + r.roundsPlayed.offline)} definition={DEFINITIONS.rounds} sub={`${fmtNum(r.roundsPlayed.online)} online · ${fmtNum(r.roundsPlayed.offline)} offline`} />
          </KpiGrid>
          <Card className="mb-6">
            <ModeTable online={r.matches.online} bots={r.matches.bots} local={r.matches.local} />
          </Card>

          <div className="mb-6 grid gap-4 xl:grid-cols-2">
            <Card>
              <CardBody>
                <TimeSeriesChart
                  title="Active and new players per day"
                  definition={DEFINITIONS.activePlayers}
                  data={r.daily}
                  xKey="date"
                  xFormat={fmtDay}
                  series={[
                    { key: "activePlayers", label: "Active", color: "--a-series-1" },
                    { key: "newPlayers", label: "New", color: "--a-series-2" },
                  ]}
                />
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <StackedBarChart
                  title="Matches started per day, by mode"
                  definition="Online observed by the server; bots/local from telemetry."
                  data={r.daily}
                  xKey="date"
                  xFormat={fmtDay}
                  series={[
                    { key: "onlineStarted", label: "Online", color: "--a-series-1" },
                    { key: "botMatches", label: "Bots", color: "--a-series-2" },
                    { key: "localMatches", label: "Local", color: "--a-series-3" },
                  ]}
                />
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <StackedBarChart
                  title="Online match outcomes per day"
                  definition="Matches by start day, split by how they ended (status as of now)."
                  data={r.daily}
                  xKey="date"
                  xFormat={fmtDay}
                  series={[
                    { key: "onlineCompleted", label: "Completed", color: "--a-series-1" },
                    { key: "onlineAbandoned", label: "Abandoned", color: "--a-series-2" },
                  ]}
                />
              </CardBody>
            </Card>
            <Card>
              <CardBody>
                <TimeSeriesChart
                  title="Concurrent players per day"
                  definition={DEFINITIONS.avgConcurrent}
                  data={r.daily}
                  xKey="date"
                  xFormat={fmtDay}
                  valueFormat={(v) => (v === null ? "—" : String(Math.round(v * 10) / 10))}
                  series={[
                    { key: "avgConcurrent", label: "Average", color: "--a-series-1" },
                    { key: "peakConcurrent", label: "Peak", color: "--a-series-2" },
                  ]}
                />
              </CardBody>
            </Card>
          </div>

          <div className="mb-6 grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader title="Game mode popularity" description="Share of matches started in the period." />
              <CardBody>
                <ShareBars
                  rows={r.modePopularity.map((m) => ({
                    label: m.mode === "online" ? "Online multiplayer" : m.mode === "bots" ? "Play with bots" : "Local pass-and-play",
                    value: m.matches,
                    share: m.share,
                    color: m.mode === "online" ? "--a-series-1" : m.mode === "bots" ? "--a-series-2" : "--a-series-3",
                  }))}
                />
                {r.modePopularity[0] && r.modePopularity[0].matches > 0 && (
                  <p className="mt-3 text-[12.5px] text-(--a-text-2)" data-testid="most-popular-mode">
                    Most popular: <span className="font-medium text-(--a-text)">{r.modePopularity[0].mode}</span>
                  </p>
                )}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Bot & local usage" description="Browser telemetry. Bots are never counted as players." />
              <CardBody className="space-y-2 text-[13px]">
                <div className="flex justify-between"><span>Bot matches</span><span className="tabular font-medium">{fmtNum(r.botUsage.matches)}</span></div>
                <div className="flex justify-between"><span>Browsers playing bots</span><span className="tabular font-medium">{fmtNum(r.botUsage.browsers)}</span></div>
                <div className="flex justify-between"><span>Bot seats (not people)</span><span className="tabular text-(--a-text-2)">{fmtNum(r.botUsage.botSeats)}</span></div>
                <div className="flex justify-between text-(--a-text-2)"><span>Difficulty easy / medium / hard</span><span className="tabular">{r.botUsage.byDifficulty.easy} / {r.botUsage.byDifficulty.medium} / {r.botUsage.byDifficulty.hard}</span></div>
                <hr className="border-(--a-border)" />
                <div className="flex justify-between"><span>Local matches</span><span className="tabular font-medium">{fmtNum(r.localUsage.matches)}</span></div>
                <div className="flex justify-between"><span>Browsers hosting local play</span><span className="tabular font-medium">{fmtNum(r.localUsage.browsers)}</span></div>
                <div className="flex justify-between"><span>Local participant seats</span><span className="tabular text-(--a-text-2)">{fmtNum(r.localUsage.participantSeats)}</span></div>
                <p className="text-[11.5px] text-(--a-text-3)">Local participants are never identified; the same people may fill seats in several matches.</p>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Online usage" />
              <CardBody className="space-y-2 text-[13px]">
                <div className="flex justify-between"><span>Online matches</span><span className="tabular font-medium">{fmtNum(r.onlineUsage.matches)}</span></div>
                <div className="flex justify-between"><span>Unique participants</span><span className="tabular font-medium">{fmtNum(r.onlineUsage.uniquePlayers)}</span></div>
                <div className="flex justify-between"><span>Human seats filled</span><span className="tabular text-(--a-text-2)">{fmtNum(r.onlineUsage.humanSeats)}</span></div>
                <div className="flex justify-between"><span>Rounds per completed match</span><span className="tabular text-(--a-text-2)">{r.matches.online.avgRounds ?? "—"}</span></div>
              </CardBody>
            </Card>
          </div>

          <Card className="mb-6">
            <CardHeader title="Player retention" description={DEFINITIONS.retention} />
            <Table>
              <thead>
                <tr>
                  <Th>Cohort (first seen in period)</Th>
                  <Th className="text-right">Day 1</Th>
                  <Th className="text-right">Day 7</Th>
                  <Th className="text-right">Day 30</Th>
                </tr>
              </thead>
              <tbody>
                <Tr>
                  <Td className="tabular">{fmtNum(r.retention.cohortSize)} identities</Td>
                  {([r.retention.d1, r.retention.d7, r.retention.d30] as const).map((c, i) => (
                    <Td key={i} className="tabular text-right">
                      {c.rate === null ? <span className="text-(--a-text-3)">not yet measurable</span> : <>{fmtPct(c.rate)} <span className="text-(--a-text-3)">({c.retained}/{c.eligible})</span></>}
                    </Td>
                  ))}
                </Tr>
              </tbody>
            </Table>
          </Card>
        </div>
      )}

      <Card className="mb-6">
        <CardHeader
          title="Leaderboard analytics"
          description="All-time online statistics. Includes players hidden from the public leaderboard (flagged)."
          actions={
            <Select aria-label="Leaderboard sort" value={lbSort} onChange={(e) => setLbSort(e.target.value)}>
              <option value="points">Total points</option>
              <option value="wins">Wins</option>
              <option value="winRate">Win rate (≥3 games)</option>
              <option value="best">Best match</option>
            </Select>
          }
        />
        {lb.error ? (
          <ErrorState message={errorMessage(lb.error)} onRetry={lb.reload} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>#</Th>
                <Th>Player</Th>
                <Th className="text-right">Points</Th>
                <Th className="text-right">Games</Th>
                <Th className="text-right">Wins</Th>
                <Th className="text-right">Win rate</Th>
                <Th className="text-right">Best match</Th>
                <Th className="text-right">Police accuracy</Th>
              </tr>
            </thead>
            <tbody>
              {(lb.data?.rows ?? []).map((p) => (
                <Tr key={p.guestId}>
                  <Td className="tabular">{p.rank}</Td>
                  <Td>
                    <Link href={`/admin/players/${p.guestId}`} className="flex items-center gap-2 hover:underline">
                      <AvatarChip avatar={p.avatar} size={22} />
                      {p.nickname}
                      {!p.public && <Badge>hidden</Badge>}
                      {p.status !== "ACTIVE" && <Badge tone="warning">{p.status.toLowerCase()}</Badge>}
                    </Link>
                  </Td>
                  <Td className="tabular text-right">{fmtNum(p.totalPoints)}</Td>
                  <Td className="tabular text-right">{fmtNum(p.gamesPlayed)}</Td>
                  <Td className="tabular text-right">{fmtNum(p.gamesWon)}</Td>
                  <Td className="tabular text-right">{fmtPct(p.winRate, 0)}</Td>
                  <Td className="tabular text-right">{fmtNum(p.highestMatchScore)}</Td>
                  <Td className="tabular text-right">{fmtPct(p.guessAccuracy, 0)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Measurement notes" />
        <CardBody className="space-y-2 text-[12.5px] text-(--a-text-2)">
          <p><strong className="text-(--a-text)">Measured players vs identities.</strong> Every player number counts guest identities (pseudonymous browser ids), not verified people.</p>
          <p><strong className="text-(--a-text)">Bot &amp; local modes</strong> run entirely in the browser and are counted only when the browser reports them. Offline play that is never followed by a connection, blocked requests, Do-Not-Track/Global Privacy Control, or cleared storage all cause <em>undercounting</em>. Duplicates are removed by event id.</p>
          <p><strong className="text-(--a-text)">Bots</strong> are never counted as players: online takeovers keep the human&apos;s seat record and offline bot seats are reported separately.</p>
          <p><strong className="text-(--a-text)">Retention windows</strong>: detailed sessions are kept for a limited period (see deployment docs); metrics for older periods may be incomplete.</p>
        </CardBody>
      </Card>
    </>
  );
}
