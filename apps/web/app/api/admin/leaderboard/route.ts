import { getLeaderboardAnalytics } from "@chor-police/database";
import { adminRoute, intParam } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";

const SORTS = ["points", "wins", "winRate", "best"] as const;

/** Leaderboard analytics. Unlike the public board it includes players who opted out (flagged). */
export const GET = adminRoute({ permission: "analytics:view" }, async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const s = sp.get("sort");
  const sort = (SORTS as readonly string[]).includes(s ?? "") ? (s as (typeof SORTS)[number]) : "points";
  return json({ sort, rows: await getLeaderboardAnalytics(ctx.db, sort, intParam(sp.get("limit"), 25, 1, 100)) });
});
