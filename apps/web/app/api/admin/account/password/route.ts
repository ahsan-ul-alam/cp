import { z } from "zod";
import {
  AdminInputError,
  createAdminSession,
  csrfTokenFor,
  setAdminPassword,
  verifyPassword,
} from "@chor-police/database";
import { sessionSecret } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson, sessionCookieHeader } from "@/lib/admin/http";

const body = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});

/** Change own password. Every session (including this one) is revoked; a fresh one is issued. */
export const POST = adminRoute({ mutate: true }, async (req, ctx) => {
  const parsed = body.safeParse(await readJson(req, 4096));
  if (!parsed.success) return errorJson(400, "invalid_payload");
  if (!(await verifyPassword(parsed.data.currentPassword, ctx.session.admin.passwordHash))) {
    await ctx.audit({ action: "account.password", outcome: "failure", details: { reason: "bad_current" } });
    return errorJson(401, "invalid_credentials");
  }
  try {
    await setAdminPassword(ctx.db, ctx.admin.id, parsed.data.newPassword);
  } catch (err) {
    if (err instanceof AdminInputError) return errorJson(400, "weak_password", { message: err.message });
    throw err;
  }
  await ctx.audit({ action: "account.password" });
  const account = await ctx.db.adminAccount.findUniqueOrThrow({ where: { id: ctx.admin.id } });
  // The new session inherits MFA completion from the one that made the change.
  const { token, session } = await createAdminSession(ctx.db, account, {
    userAgent: req.headers.get("user-agent"),
    ip: ctx.ip,
  });
  if (!session.mfaVerified)
    await ctx.db.adminSession.update({ where: { id: session.id }, data: { mfaVerified: true } });
  const res = json({ ok: true, csrfToken: csrfTokenFor(token, sessionSecret()) });
  res.headers.append("set-cookie", sessionCookieHeader(token));
  return res;
});
