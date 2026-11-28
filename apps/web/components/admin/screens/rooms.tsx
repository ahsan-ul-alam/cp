"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bot, ExternalLink, Search, WifiOff } from "lucide-react";
import type { AdminRoomActivity, AdminRoomDetail, AdminRoomSnapshot } from "@chor-police/shared";
import { adminFetch, errorMessage, useAdminQuery } from "@/lib/admin/client";
import { PHASE_LABELS, fmtDateTime, fmtDuration, fmtRelative, fmtTime, shortId } from "@/lib/admin/format";
import { useAdmin, useAdminEvent, useAdminTopics } from "../provider";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  Notice,
  PageHeader,
  Segmented,
  Skeleton,
  Table,
  Td,
  Th,
  Tr,
} from "../ui";

interface RoomsResponse {
  configured: boolean;
  reachable: number;
  total: number;
  rooms: AdminRoomSnapshot[];
  errors: string[];
}

type StatusFilter = "all" | "lobby" | "in-game" | "completed" | "abandoned";

export function healthBadge(room: Pick<AdminRoomSnapshot, "health">) {
  if (room.health === "abandoned") return <Badge tone="critical">No humans connected</Badge>;
  if (room.health === "idle") return <Badge tone="warning">Idle</Badge>;
  return <Badge tone="good">Active</Badge>;
}

export function statusBadge(status: AdminRoomSnapshot["status"]) {
  if (status === "in-game") return <Badge tone="accent">In game</Badge>;
  if (status === "completed") return <Badge tone="neutral">Final results</Badge>;
  return <Badge tone="neutral">Lobby</Badge>;
}

export function RoomsScreen() {
  const { live, tz } = useAdmin();
  const q = useAdminQuery<RoomsResponse>("/api/admin/rooms", { refreshMs: live === "live" ? 60_000 : 8_000 });
  // Socket updates are kept as timestamped patches over the last REST snapshot; patches older
  // than that snapshot are dropped when merging, so no state has to be copied in an effect.
  const [patches, setPatches] = useState<Map<string, { at: number; room: AdminRoomSnapshot | null }>>(new Map());
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useAdminTopics(["rooms"], live);
  const patch = (code: string, room: AdminRoomSnapshot | null) =>
    setPatches((m) => new Map(m).set(code, { at: Date.now(), room }));
  useAdminEvent("admin:room-created", (r) => patch(r.code, r));
  useAdminEvent("admin:room-updated", (r) => patch(r.code, r));
  useAdminEvent("admin:room-closed", (c) => patch(c.code, null));

  const baseAt = q.updatedAt ?? 0;
  const rooms = useMemo(() => {
    const m = new Map((q.data?.rooms ?? []).map((r) => [r.code, r] as const));
    for (const [code, p] of patches) {
      if (p.at < baseAt) continue;
      if (p.room) m.set(code, p.room);
      else m.delete(code);
    }
    return m;
  }, [q.data, patches, baseAt]);

  const list = useMemo(() => {
    const s = search.trim().toUpperCase();
    return [...rooms.values()]
      .filter((r) => (filter === "all" ? true : filter === "abandoned" ? r.health === "abandoned" : r.status === filter))
      .filter((r) => !s || r.code.includes(s) || r.hostName.toUpperCase().includes(s) || r.players.some((p) => p.name.toUpperCase().includes(s)))
      .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  }, [rooms, filter, search]);

  return (
    <>
      <PageHeader
        title="Live rooms"
        description="Every open online room across realtime instances. Snapshots are sanitized on the server: they never contain role assignments, unrevealed guesses or tokens."
      />
      {q.data && !q.data.configured && <Notice tone="warning" className="mb-4">Realtime monitoring is not configured: {q.data.errors.join("; ")}</Notice>}
      {q.data?.configured && q.data.reachable < q.data.total && (
        <Notice tone="critical" className="mb-4">
          {q.data.total - q.data.reachable} of {q.data.total} realtime instances are unreachable — their rooms are missing from this list. {q.data.errors.join("; ")}
        </Notice>
      )}
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-(--a-border) px-4 py-3">
          <Segmented
            label="Room status"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: `All (${rooms.size})` },
              { value: "lobby", label: "Lobby" },
              { value: "in-game", label: "In game" },
              { value: "completed", label: "Finished" },
              { value: "abandoned", label: "Abandoned" },
            ]}
          />
          <div className="relative ml-auto w-full sm:w-64">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-(--a-text-3)" aria-hidden />
            <Input aria-label="Search rooms" placeholder="Code, host or player" className="pl-8" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>
        {q.loading && !q.data ? (
          <div className="space-y-2 p-4">
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        ) : q.error && !q.data ? (
          <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />
        ) : list.length === 0 ? (
          <EmptyState title={rooms.size === 0 ? "No open rooms right now" : "No rooms match the filter"} />
        ) : (
          <Table data-testid="rooms-table">
            <thead>
              <tr>
                <Th>Room</Th>
                <Th>Status</Th>
                <Th>Phase</Th>
                <Th>Host</Th>
                <Th>Players</Th>
                <Th className="text-right">Round</Th>
                <Th>Match time</Th>
                <Th>Last activity</Th>
                <Th>Health</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <Tr key={r.code} className="cursor-pointer" onClick={() => setSelected(r.code)} data-testid={`room-row-${r.code}`}>
                  <Td>
                    <button className="font-mono font-semibold text-(--a-accent) hover:underline" onClick={() => setSelected(r.code)}>
                      {r.code}
                    </button>
                    <div className="text-[11px] text-(--a-text-3)" title={r.id}>
                      {shortId(r.id, 8)} · {r.isPublic ? "public" : "private"}
                    </div>
                  </Td>
                  <Td>{statusBadge(r.status)}</Td>
                  <Td className="whitespace-nowrap">{PHASE_LABELS[r.phase] ?? r.phase}</Td>
                  <Td>{r.hostName}</Td>
                  <Td>
                    <span className="tabular">
                      {r.connectedHumans}/{r.humanCount}
                    </span>
                    <span className="text-(--a-text-3)"> connected</span>
                    {r.botSeats > 0 && (
                      <span className="ml-1 inline-flex items-center gap-0.5 text-(--a-text-3)" title="Seats played by bots">
                        <Bot className="size-3.5" aria-hidden />
                        {r.botSeats}
                      </span>
                    )}
                  </Td>
                  <Td className="tabular text-right">{r.matchId ? `${r.round}/${r.totalRounds}` : "—"}</Td>
                  <Td className="tabular whitespace-nowrap">{r.matchStartedAt ? fmtDuration((now - r.matchStartedAt) / 1000) : "—"}</Td>
                  <Td className="whitespace-nowrap" title={fmtDateTime(r.lastActivityAt, tz)}>
                    {fmtRelative(r.lastActivityAt, now)}
                  </Td>
                  <Td>{healthBadge(r)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)} side title={selected ? `Room ${selected}` : "Room"}>
        {selected && <RoomDetailView code={selected} compact onClosed={() => setSelected(null)} />}
      </Dialog>
    </>
  );
}

interface RoomDetailResponse {
  live: AdminRoomDetail | null;
  history: Array<{
    id: string;
    createdAt: string;
    closedAt: string | null;
    closeReason: string | null;
    isPublic: boolean;
    matches: Array<{
      id: string;
      status: string;
      endReason: string | null;
      totalRounds: number;
      roundsPlayed: number;
      startedAt: string;
      endedAt: string | null;
      participants: Array<{ seat: number; name: string; guestId: string | null; isBot: boolean; finalScore: number | null; finalRank: number | null; isWinner: boolean | null }>;
    }>;
  }>;
}

export function RoomDetailView({ code, compact, onClosed }: { code: string; compact?: boolean; onClosed?: () => void }) {
  const { live: liveStatus, tz, can } = useAdmin();
  const q = useAdminQuery<RoomDetailResponse>(`/api/admin/rooms/${code}`, { refreshMs: liveStatus === "live" ? 30_000 : 5_000 });
  const [roomPatch, setRoomPatch] = useState<{ at: number; room: Partial<AdminRoomDetail> } | null>(null);
  const [liveActivity, setLiveActivity] = useState<{ at: number; entry: AdminRoomActivity }[]>([]);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closed, setClosed] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useAdminTopics([`room:${code}`], liveStatus);
  useAdminEvent("admin:room-updated", (r) => {
    if (r.code === code) setRoomPatch({ at: Date.now(), room: r });
  });
  useAdminEvent("admin:room-activity", (a) => {
    if (a.code === code) setLiveActivity((list) => [{ at: Date.now(), entry: a.entry }, ...list].slice(0, 100));
  });

  const baseAt = q.updatedAt ?? 0;
  const base = q.data?.live ?? null;
  const room: AdminRoomDetail | null = base
    ? roomPatch && roomPatch.at >= baseAt
      ? { ...base, ...roomPatch.room }
      : base
    : null;
  const activity: AdminRoomActivity[] = [
    ...liveActivity.filter((a) => a.at >= baseAt).map((a) => a.entry),
    ...(base?.activity ?? []),
  ].slice(0, 100);
  useAdminEvent("admin:room-closed", (c) => {
    if (c.code === code) setClosed(c.reason);
  });

  const canCloseAny = can("rooms:close");
  const canCloseAbandoned = can("rooms:close-abandoned");
  const allowedToClose = room && !closed && (canCloseAny || (canCloseAbandoned && room.health === "abandoned"));

  if (q.loading && !q.data) return <Skeleton className="h-40" />;
  if (q.error && !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />;

  return (
    <div className="space-y-4" data-testid="room-detail">
      {!compact ? null : (
        <Link href={`/admin/rooms/${code}`} className="inline-flex items-center gap-1 text-[12.5px] text-(--a-accent) hover:underline">
          Open full page <ExternalLink className="size-3.5" aria-hidden />
        </Link>
      )}
      {closed && <Notice tone="warning">This room was closed ({closed}).</Notice>}
      {!room && !closed && <Notice>This room is not open on any reachable instance. Stored history is shown below.</Notice>}

      {room && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {statusBadge(room.status)}
            {healthBadge(room)}
            <Badge>{PHASE_LABELS[room.phase] ?? room.phase}</Badge>
            <Badge>{room.isPublic ? "Public" : "Private"}</Badge>
            <div className="ml-auto">
              {allowedToClose && (
                <Button variant="danger" size="sm" onClick={() => setCloseOpen(true)} data-testid="close-room">
                  Close room
                </Button>
              )}
            </div>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:grid-cols-3">
            {[
              ["Room code", <span key="c" className="font-mono">{room.code}</span>],
              ["Room ID", <span key="i" className="font-mono text-[12px] break-all">{room.id}</span>],
              ["Instance", room.instanceId],
              ["Host", room.hostName],
              ["Game mode", "Online multiplayer"],
              ["Round", room.matchId ? `${room.round} of ${room.totalRounds}` : `— (max ${room.totalRounds})`],
              ["Created", fmtDateTime(room.createdAt, tz)],
              ["Match duration", room.matchStartedAt ? fmtDuration((now - room.matchStartedAt) / 1000) : "—"],
              ["Last activity", `${fmtRelative(room.lastActivityAt, now)} (${fmtTime(room.lastActivityAt, tz)})`],
              ["Rounds resolved", `${room.resolvedRounds}${room.lastOutcome ? ` · last: Chor ${room.lastOutcome === "correct" ? "caught" : "escaped"}` : ""}`],
              ["Guess timer", room.settings.guessTimerSec ? `${room.settings.guessTimerSec}s` : "Off"],
              ["Animation", `${room.settings.animationSpeed}${room.settings.skipCinematics ? ", cinematics off" : ""}`],
            ].map(([k, v]) => (
              <div key={String(k)} className="min-w-0">
                <dt className="text-[11.5px] text-(--a-text-3)">{k}</dt>
                <dd className="m-0 truncate text-(--a-text)">{v}</dd>
              </div>
            ))}
          </dl>

          <Card>
            <CardHeader title="Players" description="Scores are the public running totals every player sees. Roles are never shown." />
            <Table>
              <thead>
                <tr>
                  <Th>Seat</Th>
                  <Th>Player</Th>
                  <Th>Connection</Th>
                  <Th className="text-right">Score</Th>
                </tr>
              </thead>
              <tbody>
                {room.players.map((p) => (
                  <Tr key={p.id}>
                    <Td className="tabular">{p.seat + 1}</Td>
                    <Td>
                      {p.isBot && p.left ? (
                        <span>{p.name}</span>
                      ) : (
                        <Link href={`/admin/players/${p.id}`} className="text-(--a-accent) hover:underline">
                          {p.name}
                        </Link>
                      )}
                      {p.isHost && <Badge className="ml-1.5">Host</Badge>}
                      {room.status === "lobby" && !p.isHost && (
                        <Badge className="ml-1.5" tone={p.isReady ? "good" : "neutral"}>
                          {p.isReady ? "Ready" : "Not ready"}
                        </Badge>
                      )}
                    </Td>
                    <Td>
                      {p.isBot ? (
                        <Badge tone="warning">
                          <Bot aria-hidden /> Bot playing{p.left ? " (left)" : ""}
                        </Badge>
                      ) : p.connected ? (
                        <Badge tone="good">Connected</Badge>
                      ) : (
                        <Badge tone="critical">
                          <WifiOff aria-hidden /> Disconnected
                        </Badge>
                      )}
                    </Td>
                    <Td className="tabular text-right">{p.score ?? "—"}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <Card>
            <CardHeader title="Activity" description="Sanitized event feed for this room." />
            <CardBody className="max-h-80 overflow-y-auto p-0">
              {activity.length === 0 ? (
                <EmptyState title="No activity recorded yet" />
              ) : (
                <ol className="divide-y divide-(--a-border)">
                  {activity.map((a, i) => (
                    <li key={`${a.at}-${i}`} className="flex gap-3 px-4 py-2 text-[12.5px]">
                      <span className="tabular shrink-0 text-(--a-text-3)">{fmtTime(a.at, tz)}</span>
                      <span className="text-(--a-text)">{a.text}</span>
                    </li>
                  ))}
                </ol>
              )}
            </CardBody>
          </Card>
        </>
      )}

      {q.data && q.data.history.length > 0 && (
        <Card>
          <CardHeader title="Stored history" description="Room records with this code (codes are reused over time) and their matches." />
          <CardBody className="space-y-4">
            {q.data.history.map((h) => (
              <div key={h.id} className="text-[12.5px]">
                <div className="mb-1 text-(--a-text-2)">
                  <span className="font-mono">{shortId(h.id, 12)}</span> · opened {fmtDateTime(h.createdAt, tz)}
                  {h.closedAt && ` · closed ${fmtDateTime(h.closedAt, tz)} (${h.closeReason ?? "unknown"})`}
                </div>
                {h.matches.length === 0 ? (
                  <div className="text-(--a-text-3)">No matches played.</div>
                ) : (
                  <ul className="space-y-1">
                    {h.matches.map((m) => (
                      <li key={m.id} className="flex flex-wrap items-center gap-2">
                        {m.status === "COMPLETED" ? <Badge tone="good">Completed</Badge> : m.status === "ABANDONED" ? <Badge tone="warning">Abandoned{m.endReason ? ` · ${m.endReason}` : ""}</Badge> : <Badge tone="accent">In progress</Badge>}
                        <span className="tabular">
                          {m.roundsPlayed}/{m.totalRounds} rounds
                        </span>
                        <span className="text-(--a-text-3)">{fmtDateTime(m.startedAt, tz)}</span>
                        <span className="text-(--a-text-2)">
                          {m.participants.map((p) => `${p.name}${p.isWinner ? " 🏆" : ""}${p.finalScore !== null ? ` (${p.finalScore})` : ""}`).join(", ")}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </CardBody>
        </Card>
      )}

      {room && (
        <ConfirmDialog
          open={closeOpen}
          onOpenChange={setCloseOpen}
          danger
          title={`Close room ${room.code}?`}
          description={
            room.status === "in-game"
              ? "The match in progress ends and is recorded as ABANDONED. Scores, roles and results are not changed. Players are returned to the menu."
              : "The room is closed and its players are returned to the menu."
          }
          confirmWord={room.code}
          confirmLabel="Close room"
          extra={
            room.connectedHumans > 0 ? (
              <Notice tone="warning">{room.connectedHumans} player(s) are connected and will be removed.</Notice>
            ) : undefined
          }
          onConfirm={async ({ reason, confirm }) => {
            try {
              await adminFetch(`/api/admin/rooms/${room.code}/close`, { method: "POST", body: { reason, confirm } });
              setClosed("admin");
              onClosed?.();
            } catch (e) {
              throw new Error(errorMessage(e));
            }
          }}
        />
      )}
    </div>
  );
}
