"use client";

import { useState } from "react";
import { errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime } from "@/lib/admin/format";
import { useAdmin } from "../provider";
import { Badge, Card, EmptyState, ErrorState, Input, PageHeader, Pagination, Select, Skeleton, Table, Td, Th, Tr } from "../ui";

interface AuditResponse {
  page: number;
  pageSize: number;
  total: number;
  rows: Array<{
    id: string;
    at: string;
    adminId: string | null;
    actorEmail: string;
    action: string;
    targetType: string | null;
    targetId: string | null;
    outcome: "success" | "denied" | "failure";
    ip: string | null;
    details: Record<string, unknown> | null;
  }>;
}

export function AuditScreen() {
  const { tz } = useAdmin();
  const [page, setPage] = useState(1);
  const [action, setAction] = useState("");
  const [outcome, setOutcome] = useState("");
  const params = new URLSearchParams({ page: String(page) });
  if (action) params.set("action", action);
  if (outcome) params.set("outcome", outcome);
  const q = useAdminQuery<AuditResponse>(`/api/admin/audit?${params}`, { refreshMs: 30_000 });

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Append-only record of sign-ins, denied requests and every administrative action. The database rejects edits and deletions of these rows."
      />
      <Card>
        <div className="flex flex-wrap items-center gap-2 border-b border-(--a-border) px-4 py-3">
          <Input
            aria-label="Filter by action prefix"
            placeholder="Action prefix, e.g. player. or auth."
            className="w-full sm:w-64"
            value={action}
            onChange={(e) => {
              setAction(e.target.value);
              setPage(1);
            }}
          />
          <Select aria-label="Outcome" value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(1); }}>
            <option value="">All outcomes</option>
            <option value="success">Success</option>
            <option value="denied">Denied</option>
            <option value="failure">Failure</option>
          </Select>
        </div>
        {q.loading && !q.data ? (
          <Skeleton className="m-4 h-40" />
        ) : q.error && !q.data ? (
          <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />
        ) : q.data?.rows.length === 0 ? (
          <EmptyState title="No audit entries match" />
        ) : (
          <>
            <Table data-testid="audit-table">
              <thead>
                <tr>
                  <Th>Time</Th>
                  <Th>Actor</Th>
                  <Th>Action</Th>
                  <Th>Target</Th>
                  <Th>Outcome</Th>
                  <Th>Details</Th>
                  <Th>Address</Th>
                </tr>
              </thead>
              <tbody>
                {q.data?.rows.map((r) => (
                  <Tr key={r.id}>
                    <Td className="whitespace-nowrap">{fmtDateTime(r.at, tz)}</Td>
                    <Td className="max-w-48 truncate" title={r.actorEmail}>{r.actorEmail}</Td>
                    <Td className="font-mono text-[12px]">{r.action}</Td>
                    <Td className="font-mono text-[12px]">{r.targetType ? `${r.targetType}:${r.targetId ?? ""}` : "—"}</Td>
                    <Td>
                      <Badge tone={r.outcome === "success" ? "good" : r.outcome === "denied" ? "warning" : "critical"}>{r.outcome}</Badge>
                    </Td>
                    <Td className="max-w-md truncate text-[12px] text-(--a-text-2)" title={r.details ? JSON.stringify(r.details) : undefined}>
                      {r.details ? Object.entries(r.details).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ") : "—"}
                    </Td>
                    <Td className="text-[12px] text-(--a-text-3)">{r.ip ?? "—"}</Td>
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
