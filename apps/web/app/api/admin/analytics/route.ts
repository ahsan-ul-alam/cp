import { getAnalyticsReport, resolveDateRange } from "@chor-police/database";
import { adminTimezone } from "@/lib/admin/config";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json } from "@/lib/admin/http";

/** ?preset=today|yesterday|7d|30d|custom[&start=YYYY-MM-DD&end=YYYY-MM-DD] */
export const GET = adminRoute({ permission: "analytics:view" }, async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  let range;
  try {
    range = resolveDateRange({ preset: sp.get("preset"), start: sp.get("start"), end: sp.get("end") }, adminTimezone());
  } catch (err) {
    if (err instanceof RangeError) return errorJson(400, "invalid_range", { message: err.message });
    throw err;
  }
  return json(await getAnalyticsReport(ctx.db, range));
});
