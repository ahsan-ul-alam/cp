"use client";

import { useState } from "react";
import { adminFetch, errorMessage, setCsrfToken, useAdminQuery } from "@/lib/admin/client";
import { fmtDateTime, fmtRelative } from "@/lib/admin/format";
import { useAdmin } from "../provider";
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, Notice, PageHeader, Table, Td, Th, Tr } from "../ui";

interface SessionsResponse {
  sessions: Array<{ id: string; createdAt: string; lastSeenAt: string; expiresAt: string; userAgent: string | null; ip: string | null; current: boolean }>;
}

export function AccountScreen() {
  const { me, tz, refreshMe } = useAdmin();
  const sessions = useAdminQuery<SessionsResponse>("/api/admin/account/sessions");

  const [pw, setPw] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const [pwMsg, setPwMsg] = useState<{ tone: "good" | "critical"; text: string } | null>(null);
  const [pwBusy, setPwBusy] = useState(false);

  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [code, setCode] = useState("");
  const [disablePw, setDisablePw] = useState("");
  const [mfaMsg, setMfaMsg] = useState<{ tone: "good" | "critical"; text: string } | null>(null);

  return (
    <>
      <PageHeader title="Account & security" description={`${me.admin.email} · ${me.admin.roleLabel}`} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Change password" description="All your sessions are signed out; this one is renewed." />
          <CardBody>
            <form
              className="space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                if (pw.newPassword !== pw.confirm) return setPwMsg({ tone: "critical", text: "The new passwords do not match." });
                setPwBusy(true);
                setPwMsg(null);
                try {
                  const r = await adminFetch<{ csrfToken: string }>("/api/admin/account/password", {
                    method: "POST",
                    body: { currentPassword: pw.currentPassword, newPassword: pw.newPassword },
                  });
                  setCsrfToken(r.csrfToken);
                  setPw({ currentPassword: "", newPassword: "", confirm: "" });
                  setPwMsg({ tone: "good", text: "Password changed." });
                  sessions.reload();
                } catch (err) {
                  setPwMsg({ tone: "critical", text: errorMessage(err) });
                } finally {
                  setPwBusy(false);
                }
              }}
            >
              <div><Label htmlFor="pw-cur">Current password</Label><Input id="pw-cur" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} required /></div>
              <div><Label htmlFor="pw-new">New password</Label><Input id="pw-new" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} required /></div>
              <div><Label htmlFor="pw-conf">Repeat new password</Label><Input id="pw-conf" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} required /></div>
              <p className="text-[11.5px] text-(--a-text-3)">At least 12 characters with three of: lower-case, upper-case, digits, symbols.</p>
              {pwMsg && <Notice tone={pwMsg.tone}>{pwMsg.text}</Notice>}
              <Button type="submit" variant="primary" loading={pwBusy}>Change password</Button>
            </form>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Two-factor authentication"
            description="Time-based one-time codes from an authenticator app."
            actions={me.admin.mfaEnabled ? <Badge tone="good">On</Badge> : <Badge>Off</Badge>}
          />
          <CardBody className="space-y-3">
            {!me.features.mfaAvailable ? (
              <Notice tone="warning">MFA is unavailable: the server has no ADMIN_ENCRYPTION_KEY configured.</Notice>
            ) : me.admin.mfaEnabled ? (
              <>
                <p className="text-[13px] text-(--a-text-2)">To turn MFA off, confirm with your password and a current code.</p>
                <div><Label htmlFor="mfa-dpw">Password</Label><Input id="mfa-dpw" type="password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></div>
                <div><Label htmlFor="mfa-dcode">Code</Label><Input id="mfa-dcode" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></div>
                <Button
                  variant="danger"
                  onClick={async () => {
                    try {
                      await adminFetch("/api/admin/account/mfa", { method: "POST", body: { action: "disable", password: disablePw, code } });
                      setMfaMsg({ tone: "good", text: "MFA turned off." });
                      setCode("");
                      setDisablePw("");
                      await refreshMe();
                    } catch (err) {
                      setMfaMsg({ tone: "critical", text: errorMessage(err) });
                    }
                  }}
                >
                  Turn off MFA
                </Button>
              </>
            ) : setup ? (
              <>
                <p className="text-[13px] text-(--a-text-2)">Add this key to your authenticator app (manual entry, time-based), then enter the 6-digit code it shows.</p>
                <div className="rounded-md bg-(--a-surface-2) p-3 font-mono text-[13px] tracking-wider break-all select-all" data-testid="mfa-secret">{setup.secret}</div>
                <details className="text-[12px] text-(--a-text-3)"><summary>otpauth URI</summary><code className="break-all">{setup.uri}</code></details>
                <div><Label htmlFor="mfa-code">Code</Label><Input id="mfa-code" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></div>
                <Button
                  variant="primary"
                  onClick={async () => {
                    try {
                      await adminFetch("/api/admin/account/mfa", { method: "POST", body: { action: "enable", code } });
                      setSetup(null);
                      setCode("");
                      setMfaMsg({ tone: "good", text: "MFA is on. You will be asked for a code at every sign-in." });
                      await refreshMe();
                    } catch (err) {
                      setMfaMsg({ tone: "critical", text: errorMessage(err) });
                    }
                  }}
                >
                  Verify & turn on
                </Button>
              </>
            ) : (
              <Button
                variant="primary"
                onClick={async () => {
                  try {
                    setSetup(await adminFetch<{ secret: string; uri: string }>("/api/admin/account/mfa", { method: "POST", body: { action: "setup" } }));
                    setMfaMsg(null);
                  } catch (err) {
                    setMfaMsg({ tone: "critical", text: errorMessage(err) });
                  }
                }}
              >
                Set up MFA
              </Button>
            )}
            {mfaMsg && <Notice tone={mfaMsg.tone}>{mfaMsg.text}</Notice>}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader
          title="Your active sessions"
          description={`Sessions end after ${Math.round(me.session.idleTimeoutSec / 60)} minutes of inactivity or 12 hours after sign-in.`}
          actions={
            <Button
              size="sm"
              onClick={async () => {
                await adminFetch("/api/admin/account/sessions", { method: "POST", body: { action: "revoke-others" } });
                sessions.reload();
              }}
            >
              Sign out other sessions
            </Button>
          }
        />
        <Table>
          <thead>
            <tr>
              <Th>Started</Th>
              <Th>Last active</Th>
              <Th>Expires</Th>
              <Th>Browser</Th>
              <Th>Address</Th>
            </tr>
          </thead>
          <tbody>
            {(sessions.data?.sessions ?? []).map((s) => (
              <Tr key={s.id}>
                <Td className="whitespace-nowrap">{fmtDateTime(s.createdAt, tz)} {s.current && <Badge tone="accent">this one</Badge>}</Td>
                <Td>{fmtRelative(s.lastSeenAt)}</Td>
                <Td className="whitespace-nowrap">{fmtDateTime(s.expiresAt, tz)}</Td>
                <Td className="max-w-xs truncate text-[12px]" title={s.userAgent ?? undefined}>{s.userAgent ?? "—"}</Td>
                <Td className="text-[12px]">{s.ip ?? "—"}</Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
