import { ADMIN_TICKET_TTL_MS, signAdminTicket } from "@chor-police/database";
import { internalSecret } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json } from "@/lib/admin/http";

/**
 * Short-lived (60 s), single-use ticket for the realtime server's /admin namespace. The realtime
 * server verifies the signature, then re-checks the session in PostgreSQL and applies RBAC to
 * every subscription — the ticket alone grants nothing beyond the role it names.
 */
export const POST = adminRoute({ mutate: true, permission: "dashboard:view" }, async (_req, ctx) => {
  const secret = internalSecret();
  if (!secret) return errorJson(503, "realtime_not_configured");
  const ticket = signAdminTicket({ sid: ctx.session.id, aid: ctx.admin.id, role: ctx.admin.role }, secret);
  return json({ ticket, expiresInMs: ADMIN_TICKET_TTL_MS });
});
