/**
 * The only way admin API routes are written. Every request passes, in order:
 *   database available → same-origin + CSRF (mutations) → session cookie → session validity
 *   (revoked / absolute / idle expiry / account disabled / password changed) → MFA completed →
 *   permission → handler. Denials are audited; unexpected errors are contained and counted.
 *
 * Frontend checks only hide UI. This guard is what protects data.
 */
import { connection, type NextRequest } from "next/server";
import { hasPermission, permissionsFor, type AdminRole, type Permission } from "@chor-police/shared";
import {
  checkSession,
  csrfTokenFor,
  findSessionByToken,
  getPrisma,
  recordSystemError,
  safeEqual,
  touchSession,
  writeAudit,
  type Db,
  type SessionWithAdmin,
} from "@chor-police/database";
import { AdminConfigError, sessionSecret } from "./config";
import { clearSessionCookieHeader, errorJson, isSameOrigin, maskedClientIp, readSessionToken } from "./http";
import { recordFailure, recordRequest } from "./metrics";

export interface AdminContext {
  db: Db;
  session: SessionWithAdmin;
  admin: { id: string; email: string; displayName: string; role: AdminRole };
  permissions: Permission[];
  ip: string | null;
  sessionToken: string;
  /** Append an audit entry attributed to this admin. Never throws. */
  audit(entry: {
    action: string;
    targetType?: string;
    targetId?: string;
    outcome?: "success" | "denied" | "failure";
    details?: Record<string, unknown>;
  }): Promise<void>;
}

export interface GuardOptions {
  permission?: Permission;
  /** State-changing route: requires same-origin and a valid x-csrf-token header. */
  mutate?: boolean;
  /** Allow sessions that still owe the MFA step (MFA verify + logout + me). */
  allowMfaPending?: boolean;
}

type Handler<P> = (req: NextRequest, ctx: AdminContext, params: P) => Promise<Response>;

export function adminRoute<P = Record<string, never>>(opts: GuardOptions, handler: Handler<P>) {
  return async (req: NextRequest, routeCtx?: { params?: Promise<P> }): Promise<Response> => {
    await connection();
    const started = performance.now();
    const route = new URL(req.url).pathname;
    try {
      const db = getPrisma();
      if (!db) return errorJson(503, "database_unavailable");

      if (opts.mutate && !isSameOrigin(req)) return errorJson(403, "cross_origin");

      const token = readSessionToken(req);
      const session = token ? await findSessionByToken(db, token) : null;
      const check = checkSession(session);
      if (!check.ok || !token) {
        const reason = check.ok ? "missing" : check.reason;
        const res = errorJson(401, "unauthenticated", { reason });
        return token ? withClearedCookie(res) : res;
      }
      const s = check.session;

      if (opts.mutate) {
        const csrf = req.headers.get("x-csrf-token") ?? "";
        if (!safeEqual(csrf, csrfTokenFor(token, sessionSecret()))) return errorJson(403, "csrf");
      }

      if (!s.mfaVerified && !opts.allowMfaPending) return errorJson(401, "mfa_required");

      const ip = maskedClientIp(req);
      const admin = { id: s.admin.id, email: s.admin.email, displayName: s.admin.displayName, role: s.admin.role };
      const ctx: AdminContext = {
        db,
        session: s,
        admin,
        permissions: permissionsFor(admin.role),
        ip,
        sessionToken: token,
        audit: async (e) => {
          try {
            await writeAudit(db, {
              adminId: admin.id,
              actorEmail: admin.email,
              action: e.action,
              targetType: e.targetType ?? null,
              targetId: e.targetId ?? null,
              outcome: e.outcome ?? "success",
              ip,
              details: e.details ?? null,
            });
          } catch (err) {
            console.error("audit write failed", err);
          }
        },
      };

      if (opts.permission && !hasPermission(admin.role, opts.permission)) {
        await ctx.audit({
          action: "access.denied",
          targetType: "route",
          targetId: `${req.method} ${route}`.slice(0, 128),
          outcome: "denied",
          details: { permission: opts.permission, role: admin.role },
        });
        return errorJson(403, "forbidden", { permission: opts.permission });
      }

      void touchSession(db, s).catch(() => {});
      const params = ((await routeCtx?.params) ?? {}) as P;
      return await handler(req, ctx, params);
    } catch (err) {
      if (err instanceof AdminConfigError) return errorJson(503, "admin_not_configured", { message: err.message });
      recordFailure(route, err);
      console.error("admin route failed", route, err);
      const db = getPrisma();
      if (db)
        void recordSystemError(db, {
          source: "web",
          code: "admin_api_error",
          message: `${req.method} ${route}: ${err instanceof Error ? err.message : String(err)}`,
        }).catch(() => {});
      return errorJson(500, "internal_error");
    } finally {
      recordRequest(performance.now() - started);
    }
  };
}

function withClearedCookie(res: Response): Response {
  res.headers.append("set-cookie", clearSessionCookieHeader());
  return res;
}

/** Parse a positive integer query param within bounds. */
export function intParam(v: string | null, def: number, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) return def;
  return Math.min(max, Math.max(min, n));
}
