"use client";

import Link from "next/link";
import { useState } from "react";
import type { PlayerDetail } from "@chor-police/database";
import { adminFetch, errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime, fmtDuration, fmtNum, fmtPct, fmtRelative } from "@/lib/admin/format";
import { DEFINITIONS, KpiCard, KpiGrid } from "../kpi";
import { useAdmin } from "../provider";
import { Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, EmptyState, ErrorState, Label, Notice, PageHeader, Select, Skeleton, Table, Td, Th, Tr } from "../ui";
import { AvatarChip, GuestStatusBadge } from "./players";

type Detail = PlayerDetail & {
  live: { known: boolean; online: boolean | null; room: { code: string; status: string; phase: string } | null };
};

type Action = "suspend" | "restore" | "disable" | "revoke";

const ACTION_TEXT: Record<Action, { title: string; label: string; body: string }> = {
  suspend: {
    title: "Suspend this guest identity?",
    label: "Suspend",
    body: "The identity is disconnected and cannot connect to multiplayer until the suspension ends or is lifted. If they are mid-match, a bot finishes their seat. Scores and results are not changed.",
  },
  disable: {
    title: "Disable this guest identity?",
    label: "Disable",
    body: "Permanent block until an Admin restores it. The identity is disconnected immediately; a bot finishes any match in progress. Note: guests are pseudonymous — a person can obtain a new identity by clearing browser storage.",
  },
  revoke: {
    title: "Revoke active sessions?",
    label: "Revoke sessions",
    body: "All live connections are closed and the reconnect token is invalidated. The browser will receive a brand-new guest identity on its next visit; statistics stay with this identity.",
  },
  restore: {
    title: "Restore this guest identity?",
    label: "Restore",
    body: "The identity may connect and play again.",
  },
};

export function PlayerDetailScreen({ id }: { id: string }) {
  const { tz, can } = useAdmin();
  const q = useAdminQuery<Detail>(`/api/admin/players/${id}`, { refreshMs: 30_000 });
  const [action, setAction] = useState<Action | null>(null);
  const [duration, setDuration] = useState("24");
  const [done, setDone] = useState<string | null>(null);

  if (q.loading && !q.data) return <Skeleton className="h-64" />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />;
  const d = q.data!;
  const st = d.identity.status;
  const canModerate = can("players:moderate");
  const canDisable = can("players:disable");

  return (
    <>
      <PageHeader
        title={d.profile?.nickname ?? "Unnamed guest"}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <AvatarChip avatar={d.profile?.avatar ?? null} size={22} />
            <span className="font-mono text-[12px]">{d.identity.guestId}</span>
            <GuestStatusBadge status={st} until={d.identity.suspendedUntil} />
            {d.live.known ? (
              d.live.online ? <Badge tone="good">Online now</Badge> : <Badge>Offline</Badge>
            ) : (
              <Badge>Presence unknown</Badge>
            )}
            {d.live.room && (
              <Link href={`/admin/rooms/${d.live.room.code}`} className="text-(--a-accent) hover:underline">
                In room {d.live.room.code}
              </Link>
            )}
            {d.profile && !d.profile.showOnLeaderboard && <Badge>Hidden from public leaderboard</Badge>}
          </span>
        }
        actions={
          canModerate ? (
            <>
              {st === "ACTIVE" && (
                <Button onClick={() => setAction("suspend")} data-testid="action-suspend">
                  Suspend
                </Button>
              )}
              {st === "ACTIVE" && canDisable && (
                <Button variant="danger" onClick={() => setAction("disable")} data-testid="action-disable">
                  Disable
                </Button>
              )}
              {(st === "SUSPENDED" || (st === "DISABLED" && canDisable)) && (
                <Button variant="primary" onClick={() => setAction("restore")} data-testid="action-restore">
                  Restore
                </Button>
              )}
              <Button onClick={() => setAction("revoke")} data-testid="action-revoke">
                Revoke sessions
              </Button>
            </>
          ) : undefined
        }
      />
      {done && <Notice tone="good" className="mb-4">{done}</Notice>}
      {d.identity.statusReason && st !== "ACTIVE" && (
        <Notice tone="warning" className="mb-4">
          Reason: {d.identity.statusReason} ({fmtDateTime(d.identity.statusChangedAt, tz)})
        </Notice>
      )}

      <KpiGrid className="mb-6">
        <KpiCard label="Games played" value={fmtNum(d.stats?.gamesPlayed ?? 0)} sub={d.stats ? `${d.stats.gamesWon} won · ${fmtPct(d.stats.winRate, 0)}` : "No completed online match"} />
        <KpiCard label="Rounds played" value={fmtNum(d.stats?.roundsPlayed ?? 0)} />
        <KpiCard label="Total score" value={fmtNum(d.stats?.totalPoints ?? 0)} sub={d.stats ? `Best match ${fmtNum(d.stats.highestMatchScore)}` : undefined} />
        <KpiCard
          label="Police accuracy"
          value={d.stats && d.stats.correctGuesses + d.stats.incorrectGuesses > 0 ? fmtPct(d.stats.correctGuesses / (d.stats.correctGuesses + d.stats.incorrectGuesses), 0) : "—"}
          sub={d.stats ? `${d.stats.correctGuesses} correct · ${d.stats.incorrectGuesses} missed` : undefined}
        />
        <KpiCard label="Sessions" value={fmtNum(d.sessions.count)} sub={`${fmtNum(d.sessions.reconnects)} reconnects`} definition={DEFINITIONS.activePlayers} />
        <KpiCard label="Avg session" value={fmtDuration(d.sessions.avgDurationSec)} sub={`Total ${fmtDuration(d.sessions.totalDurationSec)}`} />
        <KpiCard label="First seen" value={<span className="text-[16px]">{fmtDateTime(d.identity.firstSeen, tz)}</span>} />
        <KpiCard label="Last active" value={<span className="text-[16px]">{fmtRelative(d.identity.lastActive)}</span>} sub={fmtDateTime(d.identity.lastActive, tz)} />
      </KpiGrid>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title="Game mode usage" />
          <CardBody className="space-y-2 text-[13px]">
            <div className="flex justify-between"><span>Online matches</span><span className="tabular font-medium">{d.participation.modeUsage.online}</span></div>
            <div className="flex justify-between"><span>Rooms joined</span><span className="tabular font-medium">{d.participation.rooms}</span></div>
            <div className="flex justify-between text-(--a-text-3)"><span>Bots / local</span><span>Not attributable</span></div>
            <p className="text-[11.5px] text-(--a-text-3)">Bot and local matches run in the browser and are reported anonymously, so they cannot be linked to this identity.</p>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Roles held" description="Historical totals from resolved rounds." />
          <CardBody className="grid grid-cols-2 gap-2 text-[13px]">
            {d.stats
              ? (["babu", "police", "dakat", "chor"] as const).map((r) => (
                  <div key={r} className="flex justify-between capitalize"><span>{r}</span><span className="tabular font-medium">{d.stats!.roleCounts[r]}</span></div>
                ))
              : <span className="text-(--a-text-3)">No data</span>}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Moderation history" />
          <CardBody className="max-h-56 space-y-2 overflow-y-auto text-[12.5px]">
            {d.moderation.length === 0 ? (
              <span className="text-(--a-text-3)">No moderation actions.</span>
            ) : (
              d.moderation.map((m) => (
                <div key={m.id}>
                  <div className="flex items-center gap-2">
                    <Badge tone={m.action === "RESTORE" ? "good" : m.action === "DISABLE" ? "critical" : "warning"}>{m.action.replace("_", " ").toLowerCase()}</Badge>
                    <span className="text-(--a-text-3)">{fmtDateTime(m.at, tz)}</span>
                  </div>
                  <div className="mt-0.5 text-(--a-text-2)">{m.reason} — {m.admin?.displayName ?? "deleted admin"}</div>
                </div>
              ))
            )}
          </CardBody>
        </Card>
      </div>

      <Card className="mb-6">
        <CardHeader title="Match history" description="Online matches this identity sat in (most recent 25)." />
        {d.matches.length === 0 ? (
          <EmptyState title="No online matches" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Room</Th>
                <Th>Status</Th>
                <Th>Started</Th>
                <Th className="text-right">Rounds</Th>
                <Th className="text-right">Score</Th>
                <Th className="text-right">Rank</Th>
              </tr>
            </thead>
            <tbody>
              {d.matches.map((m) => (
                <Tr key={m.matchId}>
                  <Td><Link href={`/admin/rooms/${m.roomCode}`} className="font-mono text-(--a-accent) hover:underline">{m.roomCode}</Link></Td>
                  <Td>{m.status === "COMPLETED" ? (m.isWinner ? <Badge tone="good">Won</Badge> : <Badge>Completed</Badge>) : m.status === "ABANDONED" ? <Badge tone="warning">Abandoned</Badge> : <Badge tone="accent">In progress</Badge>}</Td>
                  <Td className="whitespace-nowrap">{fmtDateTime(m.startedAt, tz)}</Td>
                  <Td className="tabular text-right">{m.roundsPlayed}/{m.totalRounds}</Td>
                  <Td className="tabular text-right">{m.finalScore ?? "—"}</Td>
                  <Td className="tabular text-right">{m.finalRank ?? "—"}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Recent sessions" description="Periods with a live multiplayer connection." />
        {d.sessions.recent.length === 0 ? (
          <EmptyState title="No sessions recorded" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Started</Th>
                <Th>Ended</Th>
                <Th className="text-right">Duration</Th>
                <Th className="text-right">Connections</Th>
                <Th className="text-right">Reconnects</Th>
              </tr>
            </thead>
            <tbody>
              {d.sessions.recent.map((s) => (
                <Tr key={s.id}>
                  <Td className="whitespace-nowrap">{fmtDateTime(s.startedAt, tz)}</Td>
                  <Td className="whitespace-nowrap">{s.endedAt ? fmtDateTime(s.endedAt, tz) : <Badge tone="good">Open</Badge>}</Td>
                  <Td className="tabular text-right">{fmtDuration((new Date(s.endedAt ?? s.lastSeenAt).getTime() - new Date(s.startedAt).getTime()) / 1000)}</Td>
                  <Td className="tabular text-right">{s.connections}</Td>
                  <Td className="tabular text-right">{s.reconnects}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {action && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setAction(null)}
          danger={action !== "restore"}
          title={ACTION_TEXT[action].title}
          description={ACTION_TEXT[action].body}
          confirmWord={action.toUpperCase()}
          confirmLabel={ACTION_TEXT[action].label}
          extra={
            action === "suspend" ? (
              <div>
                <Label htmlFor="suspend-duration">Duration</Label>
                <Select id="suspend-duration" value={duration} onChange={(e) => setDuration(e.target.value)}>
                  <option value="1">1 hour</option>
                  <option value="24">24 hours</option>
                  <option value="168">7 days</option>
                  <option value="720">30 days</option>
                  <option value="">Until restored</option>
                </Select>
              </div>
            ) : undefined
          }
          onConfirm={async ({ reason, confirm }) => {
            try {
              const r = await adminFetch<{ realtime: { instancesNotified: number; instancesTotal: number; socketsClosed: number } }>(
                `/api/admin/players/${id}/moderate`,
                {
                  method: "POST",
                  body: { action, reason, confirm, ...(action === "suspend" && duration ? { durationHours: Number(duration) } : {}) },
                },
              );
              setDone(
                `${ACTION_TEXT[action].label} applied. ${r.realtime.socketsClosed} live connection(s) closed; ${r.realtime.instancesNotified}/${r.realtime.instancesTotal} realtime instances notified.`,
              );
              q.reload();
            } catch (e) {
              throw new Error(errorMessage(e));
            }
          }}
        />
      )}
    </>
  );
}
