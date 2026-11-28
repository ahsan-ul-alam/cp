import { getOverviewHistorical, getRecentMatches, resolveDateRange } from "@chor-police/database";
import { adminTimezone } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";
import { getLiveOverview } from "@/lib/admin/realtime";

/**
 * Overview = live counters (from realtime instances, de-duplicated) + historical figures (SQL).
 * The two are reported separately: a socket count is never substituted for a player count, and
 * an unreachable realtime tier yields `null` (unknown) rather than zero.
 */
export const GET = adminRoute({ permission: "dashboard:view" }, async (_req, ctx) => {
  const tz = adminTimezone();
  const today = resolveDateRange({ preset: "today" }, tz);
  const [historical, live, recentMatches] = await Promise.all([
    getOverviewHistorical(ctx.db, today),
    getLiveOverview(),
    getRecentMatches(ctx.db, 8),
  ]);
  const { onlineGuestIds: _ids, ...liveOut } = live;
  void _ids;
  return json({ generatedAt: new Date().toISOString(), timezone: tz, live: liveOut, historical, recentMatches });
});
