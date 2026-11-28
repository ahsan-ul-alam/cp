import { adminRoute, intParam } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";
import { getLiveErrors } from "@/lib/admin/realtime";

/** Stored (deduplicated) errors plus each realtime instance's in-memory recent errors. */
export const GET = adminRoute({ permission: "system:errors" }, async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const page = intParam(sp.get("page"), 1, 1, 1000);
  const pageSize = 25;
  const source = sp.get("source");
  const where = source ? { source } : {};
  const [total, rows, live, summary] = await Promise.all([
    ctx.db.systemErrorLog.count({ where }),
    ctx.db.systemErrorLog.findMany({ where, orderBy: { lastSeenAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    getLiveErrors(),
    ctx.db.systemErrorLog.groupBy({
      by: ["source", "code"],
      where: { lastSeenAt: { gte: new Date(Date.now() - 24 * 3_600_000) } },
      _sum: { count: true },
      orderBy: { _sum: { count: "desc" } },
      take: 10,
    }),
  ]);
  return json({
    page,
    pageSize,
    total,
    rows: rows.map((r) => ({
      id: r.id,
      source: r.source,
      instanceId: r.instanceId,
      code: r.code,
      message: r.message,
      count: r.count,
      firstSeenAt: r.firstSeenAt.toISOString(),
      lastSeenAt: r.lastSeenAt.toISOString(),
    })),
    last24h: summary.map((s) => ({ source: s.source, code: s.code, count: s._sum.count ?? 0 })),
    live,
  });
});
