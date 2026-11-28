"use client";

import { useState } from "react";
import type { AdminErrorEntry, AdminInstanceOverview } from "@chor-police/shared";
import { errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime, fmtDuration, fmtNum, fmtRelative } from "@/lib/admin/format";
import { useAdmin, useAdminEvent, useAdminTopics } from "../provider";
import { Card, CardHeader, EmptyState, ErrorState, Notice, PageHeader, Pagination, Skeleton, StatusBadge, Table, Td, Th, Tr, type StatusTone } from "../ui";

type Status = "healthy" | "degraded" | "down" | "unknown" | "not_configured";

interface HealthResponse {
  checkedAt: string;
  services: {
    web: { status: Status; uptimeSec: number };
    postgres: { status: Status; latencyMs: number | null; error: string | null };
    realtime: { status: Status; reason: string | null; instancesTotal: number; instancesReachable: number };
    redis: { status: Status };
    worker: { status: Status };
  };
  instances: Array<{ url: string; ok: boolean; latencyMs: number | null; error: string | null; overview: AdminInstanceOverview | null }>;
  web: {
    uptimeSec: number;
    requests: number;
    failures: number;
    failuresLastHour: number;
    latencyAvgMs: number | null;
    latencyP95Ms: number | null;
    recentErrors: { at: number; route: string; message: string }[];
  };
}

interface ErrorsResponse {
  page: number;
  pageSize: number;
  total: number;
  rows: Array<{ id: string; source: string; instanceId: string | null; code: string; message: string; count: number; firstSeenAt: string; lastSeenAt: string }>;
  last24h: { source: string; code: string; count: number }[];
  live: AdminErrorEntry[];
}

const TONE: Record<Status, StatusTone> = { healthy: "good", degraded: "warning", down: "critical", unknown: "neutral", not_configured: "neutral" };
const LABEL: Record<Status, string> = { healthy: "Healthy", degraded: "Degraded", down: "Down", unknown: "Unknown", not_configured: "Not configured" };

function ServiceCard({ name, status, detail }: { name: string; status: Status; detail?: string }) {
  return (
    <div className="rounded-lg border border-(--a-border) bg-(--a-surface) p-4" data-testid={`service-${name.toLowerCase().replace(/\W+/g, "-")}`}>
      <div className="mb-2 text-[12.5px] font-medium text-(--a-text-2)">{name}</div>
      <StatusBadge tone={TONE[status]} label={LABEL[status]} />
      {detail && <div className="mt-2 text-[12px] text-(--a-text-3)">{detail}</div>}
    </div>
  );
}

export function SystemScreen() {
  const { tz, can, live } = useAdmin();
  const h = useAdminQuery<HealthResponse>("/api/admin/system/health", { refreshMs: 15_000 });
  const [page, setPage] = useState(1);
  const canErrors = can("system:errors");
  const e = useAdminQuery<ErrorsResponse>(canErrors ? `/api/admin/system/errors?page=${page}` : null, { refreshMs: 30_000 });
  const [liveErrors, setLiveErrors] = useState<AdminErrorEntry[]>([]);
  useAdminTopics(canErrors ? ["errors"] : [], live);
  useAdminEvent("admin:error", (x) => setLiveErrors((l) => [x, ...l].slice(0, 50)));

  const s = h.data?.services;
  return (
    <>
      <PageHeader
        title="System health"
        description={
          <>
            Results of live probes (database query, calls to each realtime instance, their Redis checks) — not configuration checks.
            {h.data && <span className="text-(--a-text-3)"> Checked {fmtRelative(h.data.checkedAt)}.</span>}
          </>
        }
      />
      {h.error && !h.data && <ErrorState message={errorMessage(h.error)} onRetry={h.reload} />}
      {!s ? (
        <div className="mb-6 grid gap-3 md:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
          <ServiceCard name="Web / API" status={s.web.status} detail={`Up ${fmtDuration(s.web.uptimeSec)}`} />
          <ServiceCard name="PostgreSQL" status={s.postgres.status} detail={s.postgres.latencyMs != null ? `SELECT 1 in ${s.postgres.latencyMs} ms` : (s.postgres.error ?? undefined)} />
          <ServiceCard
            name="Realtime (Socket.IO)"
            status={s.realtime.status}
            detail={s.realtime.status === "not_configured" ? (s.realtime.reason ?? undefined) : `${s.realtime.instancesReachable}/${s.realtime.instancesTotal} instances reachable`}
          />
          <ServiceCard name="Redis" status={s.redis.status} detail={s.redis.status === "unknown" ? "Reported by realtime instances" : undefined} />
          <ServiceCard name="Maintenance worker" status={s.worker.status} detail="Retention & sampling job" />
        </div>
      )}

      <Card className="mb-6">
        <CardHeader title="Realtime instances" />
        {h.data && h.data.instances.length === 0 ? (
          <EmptyState title="No realtime instances configured">Set REALTIME_INTERNAL_URLS and ADMIN_INTERNAL_SECRET on the web app.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Instance</Th>
                <Th>Status</Th>
                <Th className="text-right">Probe</Th>
                <Th className="text-right">Uptime</Th>
                <Th className="text-right">Sockets</Th>
                <Th className="text-right">Players</Th>
                <Th className="text-right">Rooms</Th>
                <Th className="text-right">Ack latency avg / p95</Th>
                <Th className="text-right">Reconnects (1h)</Th>
                <Th className="text-right">Errors (1h)</Th>
                <Th>DB / Redis</Th>
              </tr>
            </thead>
            <tbody>
              {(h.data?.instances ?? []).map((i) => {
                const o = i.overview;
                return (
                  <Tr key={i.url}>
                    <Td>
                      <div className="font-medium">{o?.instanceId ?? "—"}</div>
                      <div className="text-[11px] text-(--a-text-3)">{i.url}</div>
                    </Td>
                    <Td>{i.ok ? <StatusBadge tone="good" label="Reachable" /> : <StatusBadge tone="critical" label={i.error ?? "Unreachable"} />}</Td>
                    <Td className="tabular text-right">{i.latencyMs != null ? `${i.latencyMs} ms` : "—"}</Td>
                    <Td className="tabular text-right">{o ? fmtDuration(o.uptimeSec) : "—"}</Td>
                    <Td className="tabular text-right">{fmtNum(o?.sockets)}</Td>
                    <Td className="tabular text-right">{fmtNum(o?.onlinePlayers)}</Td>
                    <Td className="tabular text-right">{fmtNum(o?.activeRooms)}</Td>
                    <Td className="tabular text-right">{o ? `${o.metrics.latencyAvgMs ?? "—"} / ${o.metrics.latencyP95Ms ?? "—"} ms` : "—"}</Td>
                    <Td className="tabular text-right">{fmtNum(o?.metrics.reconnectsLastHour)}</Td>
                    <Td className="tabular text-right">{fmtNum(o?.metrics.errorsLastHour)}</Td>
                    <Td className="whitespace-nowrap">
                      {o ? (
                        <>
                          {o.db.configured ? (o.db.ok ? "DB ✓" : "DB ✗") : "DB –"} · {o.redis.configured ? (o.redis.ok ? "Redis ✓" : "Redis ✗") : "Redis –"}
                        </>
                      ) : "—"}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      {h.data && (
        <Card className="mb-6">
          <CardHeader title="Web API (this process)" description="Counters reset when the web process restarts." />
          <div className="grid grid-cols-2 gap-4 p-4 text-[13px] md:grid-cols-5">
            <div><div className="text-(--a-text-3)">Admin API requests</div><div className="tabular text-[18px] font-semibold">{fmtNum(h.data.web.requests)}</div></div>
            <div><div className="text-(--a-text-3)">Failures (total)</div><div className="tabular text-[18px] font-semibold">{fmtNum(h.data.web.failures)}</div></div>
            <div><div className="text-(--a-text-3)">Failures (1h)</div><div className="tabular text-[18px] font-semibold">{fmtNum(h.data.web.failuresLastHour)}</div></div>
            <div><div className="text-(--a-text-3)">Avg latency</div><div className="tabular text-[18px] font-semibold">{h.data.web.latencyAvgMs ?? "—"} ms</div></div>
            <div><div className="text-(--a-text-3)">p95 latency</div><div className="tabular text-[18px] font-semibold">{h.data.web.latencyP95Ms ?? "—"} ms</div></div>
          </div>
        </Card>
      )}

      {!canErrors ? (
        <Notice>Error details require the Moderator role or higher.</Notice>
      ) : (
        <Card>
          <CardHeader title="Recent errors" description="Deduplicated: identical errors within ten minutes increase a counter." />
          {e.data && e.data.last24h.length > 0 && (
            <div className="flex flex-wrap gap-2 border-b border-(--a-border) px-4 py-3 text-[12px]">
              <span className="text-(--a-text-3)">Last 24 h:</span>
              {e.data.last24h.map((x) => (
                <span key={`${x.source}:${x.code}`} className="rounded bg-(--a-surface-2) px-2 py-0.5">
                  {x.source}/{x.code} <span className="tabular font-medium">×{x.count}</span>
                </span>
              ))}
            </div>
          )}
          {liveErrors.length > 0 && (
            <div className="border-b border-(--a-border) px-4 py-2 text-[12px]">
              <div className="mb-1 font-medium text-(--a-text-2)">Streaming now</div>
              {liveErrors.slice(0, 5).map((x, i) => (
                <div key={i} className="truncate text-(--a-text-2)">{fmtDateTime(x.at, tz)} · {x.instanceId} · {x.code}: {x.message}</div>
              ))}
            </div>
          )}
          {e.loading && !e.data ? (
            <Skeleton className="m-4 h-24" />
          ) : e.error ? (
            <ErrorState message={errorMessage(e.error)} onRetry={e.reload} />
          ) : e.data && e.data.rows.length === 0 && e.data.live.length === 0 ? (
            <EmptyState title="No errors recorded" />
          ) : (
            <>
              <Table>
                <thead>
                  <tr>
                    <Th>Last seen</Th>
                    <Th>Source</Th>
                    <Th>Code</Th>
                    <Th>Message</Th>
                    <Th className="text-right">Count</Th>
                  </tr>
                </thead>
                <tbody>
                  {(e.data?.rows ?? []).map((r) => (
                    <Tr key={r.id}>
                      <Td className="whitespace-nowrap">{fmtDateTime(r.lastSeenAt, tz)}</Td>
                      <Td>{r.source}{r.instanceId ? ` · ${r.instanceId}` : ""}</Td>
                      <Td className="font-mono text-[12px]">{r.code}</Td>
                      <Td className="max-w-xl truncate" title={r.message}>{r.message}</Td>
                      <Td className="tabular text-right">{r.count}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              {e.data && e.data.total > e.data.pageSize && <Pagination page={e.data.page} pageSize={e.data.pageSize} total={e.data.total} onPage={setPage} />}
            </>
          )}
        </Card>
      )}
    </>
  );
}
