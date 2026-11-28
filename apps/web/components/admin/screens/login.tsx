"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { adminFetch, errorMessage, setCsrfToken } from "@/lib/admin/client";
import { Button, Input, Label, Notice } from "../ui";
import { ThemeToggle } from "../theme";

function safeNext(next: string | null): string {
  // Only same-site admin paths; never an absolute or protocol-relative URL.
  return next && next.startsWith("/admin") && !next.startsWith("//") && !next.startsWith("/admin/login") ? next : "/admin";
}

export function LoginScreen() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [step, setStep] = useState<"password" | "mfa">(params.get("step") === "mfa" ? "mfa" : "password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="grid min-h-dvh place-items-center px-4 py-10">
      <div className="absolute top-3 right-3"><ThemeToggle /></div>
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-md bg-(--a-accent) text-white"><ShieldCheck className="size-5" aria-hidden /></span>
          <div>
            <h1 className="text-[17px] font-semibold">Chor Police Admin</h1>
            <p className="text-[12.5px] text-(--a-text-2)">Authorized staff only. Activity is audited.</p>
          </div>
        </div>
        <div className="rounded-lg border border-(--a-border) bg-(--a-surface) p-5 shadow-(--a-shadow)">
          {step === "password" ? (
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  const r = await adminFetch<{ mfaRequired: boolean; csrfToken: string }>("/api/admin/auth/login", {
                    method: "POST",
                    body: { email, password },
                  });
                  setCsrfToken(r.csrfToken);
                  setPassword("");
                  if (r.mfaRequired) setStep("mfa");
                  else router.replace(next);
                } catch (err) {
                  setError(errorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div>
                <Label htmlFor="email">E-mail</Label>
                <Input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} data-testid="login-email" />
              </div>
              <div>
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} data-testid="login-password" />
              </div>
              {error && <Notice tone="critical"><span data-testid="login-error">{error}</span></Notice>}
              <Button type="submit" variant="primary" className="w-full" loading={busy} data-testid="login-submit">Sign in</Button>
            </form>
          ) : (
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  // The CSRF token may be gone after a reload; /me works while MFA is pending.
                  const me = await adminFetch<{ csrfToken: string }>("/api/admin/auth/me");
                  setCsrfToken(me.csrfToken);
                  await adminFetch("/api/admin/auth/mfa", { method: "POST", body: { code } });
                  router.replace(next);
                } catch (err) {
                  setError(errorMessage(err));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <p className="text-[13px] text-(--a-text-2)">Enter the 6-digit code from your authenticator app.</p>
              <div>
                <Label htmlFor="code">Authentication code</Label>
                <Input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} data-testid="login-code" />
              </div>
              {error && <Notice tone="critical">{error}</Notice>}
              <Button type="submit" variant="primary" className="w-full" loading={busy}>Verify</Button>
              <Button type="button" variant="ghost" className="w-full" onClick={() => setStep("password")}>Use a different account</Button>
            </form>
          )}
        </div>
        <p className="mt-4 text-center text-[11.5px] text-(--a-text-3)">There is no self-registration. Ask a Super Admin for an account.</p>
      </div>
    </div>
  );
}
