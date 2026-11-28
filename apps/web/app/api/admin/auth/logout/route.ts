import { revokeSession } from "@chor-police/database";
import { adminRoute } from "@/lib/admin/guard";
import { clearSessionCookieHeader, json } from "@/lib/admin/http";

export const POST = adminRoute({ mutate: true, allowMfaPending: true }, async (_req, ctx) => {
  await revokeSession(ctx.db, ctx.session.id);
  await ctx.audit({ action: "auth.logout" });
  const res = json({ ok: true });
  res.headers.append("set-cookie", clearSessionCookieHeader());
  return res;
});
