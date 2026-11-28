"use client";

import { useState } from "react";
import { ADMIN_ROLE_LABELS, ADMIN_ROLES, type AdminRole } from "@chor-police/shared";
import { adminFetch, errorMessage, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime } from "@/lib/admin/format";
import { useAdmin } from "../provider";
import { Badge, Button, Card, CardHeader, ConfirmDialog, Dialog, ErrorState, Input, Label, Notice, PageHeader, Select, Skeleton, Table, Td, Th, Tr } from "../ui";

interface AdminRow {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  status: "ACTIVE" | "DISABLED";
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

const PERMISSION_SUMMARY: Record<AdminRole, string> = {
  SUPER_ADMIN: "Everything, including admin accounts",
  ADMIN: "Moderate & disable players, close any room, audit log",
  MODERATOR: "Suspend players, close abandoned rooms, view errors",
  ANALYST: "Read-only dashboards, rooms, players and analytics",
};

export function AdminsScreen() {
  const { tz, me } = useAdmin();
  const q = useAdminQuery<{ admins: AdminRow[] }>("/api/admin/admins");
  const [createOpen, setCreateOpen] = useState(false);
  const [edit, setEdit] = useState<{ row: AdminRow; change: { role?: AdminRole; status?: "ACTIVE" | "DISABLED"; revokeSessions?: true } } | null>(null);
  const [form, setForm] = useState({ email: "", displayName: "", role: "ANALYST" as AdminRole, password: "" });
  const [formErr, setFormErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <>
      <PageHeader
        title="Admin accounts"
        description="There is no public sign-up. Accounts are provisioned here by a Super Admin or with the CLI (npm run admin -w @chor-police/database)."
        actions={<Button variant="primary" onClick={() => setCreateOpen(true)}>New admin</Button>}
      />
      <Card className="mb-6">
        <CardHeader title="Roles" />
        <div className="grid gap-3 p-4 text-[12.5px] sm:grid-cols-2 lg:grid-cols-4">
          {ADMIN_ROLES.map((r) => (
            <div key={r}>
              <div className="font-medium text-(--a-text)">{ADMIN_ROLE_LABELS[r]}</div>
              <div className="text-(--a-text-2)">{PERMISSION_SUMMARY[r]}</div>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        {q.loading && !q.data ? (
          <Skeleton className="m-4 h-32" />
        ) : q.error ? (
          <ErrorState message={errorMessage(q.error)} onRetry={q.reload} />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Admin</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>MFA</Th>
                <Th>Last sign-in</Th>
                <Th>Created</Th>
                <Th className="text-right">Actions</Th>
              </tr>
            </thead>
            <tbody>
              {q.data?.admins.map((a) => {
                const self = a.id === me.admin.id;
                return (
                  <Tr key={a.id}>
                    <Td>
                      <div className="font-medium">{a.displayName}{self && <Badge className="ml-1.5">you</Badge>}</div>
                      <div className="text-[12px] text-(--a-text-3)">{a.email}</div>
                    </Td>
                    <Td>
                      <Select
                        aria-label={`Role for ${a.email}`}
                        value={a.role}
                        disabled={self || a.status !== "ACTIVE"}
                        onChange={(e) => setEdit({ row: a, change: { role: e.target.value as AdminRole } })}
                      >
                        {ADMIN_ROLES.map((r) => <option key={r} value={r}>{ADMIN_ROLE_LABELS[r]}</option>)}
                      </Select>
                    </Td>
                    <Td>{a.status === "ACTIVE" ? <Badge tone="good">Active</Badge> : <Badge tone="critical">Disabled</Badge>}</Td>
                    <Td>{a.mfaEnabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}</Td>
                    <Td className="whitespace-nowrap">{fmtDateTime(a.lastLoginAt, tz)}</Td>
                    <Td className="whitespace-nowrap">{fmtDateTime(a.createdAt, tz)}</Td>
                    <Td className="text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => setEdit({ row: a, change: { revokeSessions: true } })}>Sign out everywhere</Button>
                      {!self && (
                        <Button size="sm" variant={a.status === "ACTIVE" ? "danger" : "secondary"} onClick={() => setEdit({ row: a, change: { status: a.status === "ACTIVE" ? "DISABLED" : "ACTIVE" } })}>
                          {a.status === "ACTIVE" ? "Disable" : "Enable"}
                        </Button>
                      )}
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>

      <Dialog
        open={createOpen}
        onOpenChange={(o) => { setCreateOpen(o); setFormErr(null); }}
        title="New admin account"
        description="Share the initial password through a secure channel and ask the new admin to change it and enable MFA."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                setBusy(true);
                setFormErr(null);
                try {
                  await adminFetch("/api/admin/admins", { method: "POST", body: form });
                  setCreateOpen(false);
                  setForm({ email: "", displayName: "", role: "ANALYST", password: "" });
                  q.reload();
                } catch (e) {
                  setFormErr(errorMessage(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div><Label htmlFor="na-email">E-mail</Label><Input id="na-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div><Label htmlFor="na-name">Display name</Label><Input id="na-name" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
          <div>
            <Label htmlFor="na-role">Role</Label>
            <Select id="na-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as AdminRole })}>
              {ADMIN_ROLES.map((r) => <option key={r} value={r}>{ADMIN_ROLE_LABELS[r]}</option>)}
            </Select>
          </div>
          <div>
            <Label htmlFor="na-pass">Initial password</Label>
            <Input id="na-pass" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            <p className="mt-1 text-[11.5px] text-(--a-text-3)">At least 12 characters with three of: lower-case, upper-case, digits, symbols.</p>
          </div>
          {formErr && <Notice tone="critical">{formErr}</Notice>}
        </div>
      </Dialog>

      {edit && (
        <ConfirmDialog
          open
          onOpenChange={(o) => !o && setEdit(null)}
          danger={edit.change.status === "DISABLED"}
          title={
            edit.change.role
              ? `Change ${edit.row.displayName}'s role to ${ADMIN_ROLE_LABELS[edit.change.role]}?`
              : edit.change.status
                ? `${edit.change.status === "DISABLED" ? "Disable" : "Enable"} ${edit.row.displayName}?`
                : `Sign ${edit.row.displayName} out of every session?`
          }
          description="The change takes effect immediately; their current sessions are ended."
          confirmWord={edit.row.email}
          confirmLabel="Apply"
          onConfirm={async ({ confirm, reason }) => {
            try {
              await adminFetch(`/api/admin/admins/${edit.row.id}`, { method: "PATCH", body: { ...edit.change, confirm, reason } });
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
