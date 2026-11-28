import { ADMIN_SESSION_IDLE_MS, csrfTokenFor } from "@chor-police/database";
import { ADMIN_ROLE_LABELS } from "@chor-police/shared";
import { adminTimezone, encryptionKey, sessionSecret } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";
import { realtimeConfigured } from "@/lib/admin/realtime";

/** Current admin, effective permissions and the CSRF token for mutations. */
export const GET = adminRoute({ allowMfaPending: true }, async (_req, ctx) => {
  const rt = realtimeConfigured();
  return json({
    admin: { ...ctx.admin, roleLabel: ADMIN_ROLE_LABELS[ctx.admin.role], mfaEnabled: ctx.session.admin.mfaEnabled },
    permissions: ctx.permissions,
    mfaPending: !ctx.session.mfaVerified,
    csrfToken: csrfTokenFor(ctx.sessionToken, sessionSecret()),
    timezone: adminTimezone(),
    session: {
      expiresAt: ctx.session.expiresAt.toISOString(),
      idleTimeoutSec: Math.round(ADMIN_SESSION_IDLE_MS / 1000),
    },
    features: {
      mfaAvailable: !!encryptionKey(),
      realtimeConfigured: rt.configured,
      realtimeReason: rt.reason,
    },
  });
});
