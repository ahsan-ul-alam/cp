import { connection, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createAdminSession,
  csrfTokenFor,
  dummyPasswordHash,
  getPrisma,
  isLocked,
  normalizeEmail,
  recordLoginFailure,
  verifyPassword,
  writeAudit,
} from "@chor-police/database";
import { AdminConfigError, sessionSecret } from "@/lib/admin/config";
import {
  clientAddress,
  errorJson,
  isSameOrigin,
  json,
  maskedClientIp,
  readJson,
  sessionCookieHeader,
} from "@/lib/admin/http";
import { loginLimiter } from "@/lib/admin/rate-limit";

const body = z.object({
  email: z.string().min(3).max(254),
  password: z.string().min(1).max(256),
});

export async function POST(req: NextRequest) {
  await connection();
  const db = getPrisma();
  if (!db) return errorJson(503, "database_unavailable");
  if (!isSameOrigin(req)) return errorJson(403, "cross_origin");

  const parsed = body.safeParse(await readJson(req, 4096));
  if (!parsed.success) return errorJson(400, "invalid_payload");
  const email = normalizeEmail(parsed.data.email);
  const ip = maskedClientIp(req);
  const audit = (outcome: "success" | "denied" | "failure", adminId: string | null, reason?: string) =>
    writeAudit(db, {
      adminId,
      actorEmail: email,
      action: "auth.login",
      outcome,
      ip,
      details: reason ? { reason } : null,
    }).catch((err) => console.error("audit write failed", err));

  if (!loginLimiter().take(clientAddress(req))) {
    await audit("denied", null, "rate_limited");
    return errorJson(429, "too_many_attempts");
  }

  try {
    sessionSecret();
  } catch (err) {
    if (err instanceof AdminConfigError) return errorJson(503, "admin_not_configured", { message: err.message });
    throw err;
  }

  const account = await db.adminAccount.findUnique({ where: { email } });
  if (account && isLocked(account)) {
    await audit("denied", account.id, "locked");
    return errorJson(423, "locked");
  }
  // Always run a full scrypt verification so response timing doesn't reveal which e-mails exist.
  const valid = await verifyPassword(parsed.data.password, account?.passwordHash ?? (await dummyPasswordHash()));
  if (!account || !valid || account.status !== "ACTIVE") {
    if (account && !valid) await recordLoginFailure(db, account);
    await audit("failure", account?.id ?? null, !account ? "unknown_account" : !valid ? "bad_password" : "disabled");
    return errorJson(401, "invalid_credentials");
  }

  const { token } = await createAdminSession(db, account, {
    userAgent: req.headers.get("user-agent"),
    ip,
  });
  await audit("success", account.id, account.mfaEnabled ? "mfa_pending" : undefined);
  const res = json({
    mfaRequired: account.mfaEnabled,
    csrfToken: csrfTokenFor(token, sessionSecret()),
  });
  res.headers.append("set-cookie", sessionCookieHeader(token));
  return res;
}
