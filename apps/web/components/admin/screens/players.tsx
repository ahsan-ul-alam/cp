"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { avatarById } from "@chor-police/shared";
import { errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime, fmtDuration, fmtNum, fmtPct, fmtRelative, shortId } from "@/lib/admin/format";
import { useAdmin } from "../provider";
import { Badge, Card, EmptyState, ErrorState, Input, Notice, PageHeader, Pagination, Select, Skeleton, Table, Td, Th, Tr } from "../ui";

interface PlayerRow {
  guestId: string;
  nickname: string | null;
  avatar: string | null;
  firstSeen: string;
  lastActive: string;
  status: "ACTIVE" | "SUSPENDED" | "DISABLED";
  suspendedUntil: string | null;
  gamesPlayed: number;
  gamesWon: number;
  winRate: number | null;
  roundsPlayed: number;
  totalPoints: number;
  sessions: number;
  avgSessionSec: number | null;
  online: boolean | null;
}

interface PlayersResponse {
  page: number;
  pageSize: number;
  total: number;
  presenceKnown: boolean;
  rows: PlayerRow[];
}

export function GuestStatusBadge({ status, until }: { status: PlayerRow["status"]; until?: string | null }) {
  if (status === "DISABLED") return <Badge tone="critical">Disabled</Badge>;
  if (status === "SUSPENDED")
    return <Badge tone="warning">Suspended{until ? ` until ${new Date(until).toLocaleDateString("en-GB")}` : ""}</Badge>;
  return <Badge tone="good">Active</Badge>;
}

export function AvatarChip({ avatar, size = 28 }: { avatar: string | null; size?: number }) {
  const a = avatar ? avatarById(avatar) : null;
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center rounded-full"
      style={{
        width: size,
        height: size,
        background: a ? `${a.color}33` : "var(--a-surface-2)",
        fontSize: size * 0.55,
        // Same bundled emoji font as the game, so avatars render on devices without one.
        fontFamily: "var(--font-emoji), system-ui, sans-serif",
      }}
    >
      {a?.emoji ?? "?"}
    </span>
  );
}

export function PlayersScreen() {
  const { tz } = useAdmin();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState("lastActive");
  const [online, setOnline] = useState(false);
  const [played, setPlayed] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const params = new URLSearchParams({ page: String(page), sort });
  if (debounced.trim()) params.set("q", debounced.trim());
  if (status) params.set("status", status);
  if (online) params.set("online", "1");
  if (played) params.set("played", "1");
  const q = useAdminQuery<PlayersResponse>(`/api/admin/players?${params}`, { refreshMs: 30_000 });

  return (
    <>
      <PageHeader
        title="Players"
        description="Guest identities are pseudonymous browser identities — not verified individuals. One person may hold several; nicknames are self-chosen. No contact details or IP addresses are stored."
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-(--a-border) px-4 py-3">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-(--a-text-3)" aria-hidden />
            <Input
              aria-label="Search players"
              placeholder="Nickname or guest id"
              className="pl-8"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="player-search"
            />
          </div>
          <Select aria-label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="SUSPENDED">Suspended</option>
            <option value="DISABLED">Disabled</option>
          </Select>
          <Select aria-label="Sort" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
            <option value="lastActive">Last active</option>
            <option value="firstSeen">First seen</option>
            <option value="games">Most games</option>
            <option value="points">Most points</option>
          </Select>
          <label className="flex items-center gap-1.5 text-[12.5px] text-(--a-text-2)">
            <input type="checkbox" checked={online} onChange={(e) => { setOnline(e.target.checked); setPage(1); }} />
            Online now
          </label>
          <label className="flex items-center gap-1.5 text-[12.5px] text-(--a-text-2)">
            <input type="checkbox" checked={played} onChange={(e) => { setPlayed(e.target.checked); setPage(1); }} />
            Has played
          </label>
        </div>
        {q.data && !q.data.presenceKnown && (
          <Notice tone="warning" className="m-3">Realtime server unreachable — online status is unknown.</Notice>
        )}
        {q.loading && !q.data ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-8" />)}
          </div>
        ) : q.error && !q.data ? (
          <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />
        ) : q.data?.rows.length === 0 ? (
          <EmptyState title="No players match these filters" />
        ) : (
          <>
            <Table data-testid="players-table">
              <thead>
                <tr>
                  <Th>Player</Th>
                  <Th>Status</Th>
                  <Th>Online</Th>
                  <Th>First seen</Th>
                  <Th>Last active</Th>
                  <Th className="text-right">Games</Th>
                  <Th className="text-right">Wins</Th>
                  <Th className="text-right">Win rate</Th>
                  <Th className="text-right">Rounds</Th>
                  <Th className="text-right">Score</Th>
                  <Th className="text-right">Avg session</Th>
                </tr>
              </thead>
              <tbody>
                {q.data?.rows.map((p) => (
                  <Tr key={p.guestId}>
                    <Td>
                      <Link href={`/admin/players/${p.guestId}`} className="flex items-center gap-2 hover:underline">
                        <AvatarChip avatar={p.avatar} />
                        <span className="min-w-0">
                          <span className="block truncate font-medium text-(--a-text)">{p.nickname ?? <span className="text-(--a-text-3) italic">No profile yet</span>}</span>
                          <span className="block font-mono text-[11px] text-(--a-text-3)">{shortId(p.guestId, 14)}</span>
                        </span>
                      </Link>
                    </Td>
                    <Td><GuestStatusBadge status={p.status} until={p.suspendedUntil} /></Td>
                    <Td>
                      {p.online === null ? (
                        <span className="text-(--a-text-3)">Unknown</span>
                      ) : p.online ? (
                        <Badge tone="good">Online</Badge>
                      ) : (
                        <span className="text-(--a-text-3)">Offline</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">{fmtDateTime(p.firstSeen, tz)}</Td>
                    <Td className="whitespace-nowrap" title={fmtDateTime(p.lastActive, tz)}>{fmtRelative(p.lastActive)}</Td>
                    <Td className="tabular text-right">{fmtNum(p.gamesPlayed)}</Td>
                    <Td className="tabular text-right">{fmtNum(p.gamesWon)}</Td>
                    <Td className="tabular text-right">{fmtPct(p.winRate, 0)}</Td>
                    <Td className="tabular text-right">{fmtNum(p.roundsPlayed)}</Td>
                    <Td className="tabular text-right">{fmtNum(p.totalPoints)}</Td>
                    <Td className="tabular text-right">{fmtDuration(p.avgSessionSec)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            {q.data && <Pagination page={q.data.page} pageSize={q.data.pageSize} total={q.data.total} onPage={setPage} />}
          </>
        )}
      </Card>
    </>
  );
}
