import { pingDatabase } from "@chor-police/database";
import { hasPermission } from "@chor-police/shared";
import { adminRoute } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";
import { webMetricsSnapshot } from "@/lib/admin/metrics";
import { getLiveOverview } from "@/lib/admin/realtime";

type Status = "healthy" | "degraded" | "down" | "unknown" | "not_configured";

/**
 * Health is determined by live probes (a timed `SELECT 1`, a call to every realtime instance,
 * each instance's own Redis/DB checks) — never by the mere presence of configuration.
 */
export const GET = adminRoute({ permission: "system:view" }, async (_req, ctx) => {
  let db: { status: Status; latencyMs: number | null; error: string | null };
  try {
    const latencyMs = await pingDatabase(ctx.db);
    db = { status: latencyMs > 500 ? "degraded" : "healthy", latencyMs, error: null };
  } catch (err) {
    db = { status: "down", latencyMs: null, error: err instanceof Error ? err.message : String(err) };
  }

  const live = await getLiveOverview();
  const overviews = live.instances.map((i) => i.overview).filter((o) => o !== null);

  const realtime: Status = !live.configured
    ? "not_configured"
    : live.instancesReachable === 0
      ? "down"
      : live.instancesReachable < live.instancesTotal
        ? "degraded"
        : "healthy";

  const redisConfigured = overviews.some((o) => o.redis.configured);
  const redis: Status =
    overviews.length === 0
      ? "unknown"
      : !redisConfigured
        ? "not_configured"
        : overviews.every((o) => !o.redis.configured || o.redis.ok)
          ? "healthy"
          : overviews.some((o) => o.redis.ok)
            ? "degraded"
            : "down";

  const worker: Status =
    overviews.length === 0
      ? "unknown"
      : overviews.some((o) => o.worker.lastStatus === "error")
        ? "degraded"
        : overviews.some((o) => o.worker.lastStatus === "ok")
          ? "healthy"
          : "unknown";

  const web = webMetricsSnapshot();
  const canSeeErrors = hasPermission(ctx.admin.role, "system:errors");
  return json({
    checkedAt: new Date().toISOString(),
    services: {
      web: { status: "healthy" as Status, uptimeSec: web.uptimeSec },
      postgres: db,
      realtime: {
        status: realtime,
        reason: live.reason,
        instancesTotal: live.instancesTotal,
        instancesReachable: live.instancesReachable,
      },
      redis: { status: redis },
      worker: { status: worker },
    },
    instances: live.instances.map((i) => ({
      url: i.url,
      ok: i.ok,
      latencyMs: i.latencyMs,
      error: i.error,
      overview: i.overview,
    })),
    web: {
      uptimeSec: web.uptimeSec,
      requests: web.requests,
      failures: web.failures,
      failuresLastHour: web.failuresLastHour,
      latencyAvgMs: web.latencyAvgMs,
      latencyP95Ms: web.latencyP95Ms,
      recentErrors: canSeeErrors ? web.recentErrors : [],
    },
  });
});
