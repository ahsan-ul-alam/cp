import { listAudit, type AuditOutcome } from "@chor-police/database";
import { adminRoute, intParam } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";

const OUTCOMES = ["success", "denied", "failure"] as const;

export const GET = adminRoute({ permission: "audit:view" }, async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const page = intParam(sp.get("page"), 1, 1, 10_000);
  const pageSize = intParam(sp.get("pageSize"), 50, 10, 200);
  const o = sp.get("outcome");
  const result = await listAudit(ctx.db, {
    page,
    pageSize,
    action: sp.get("action")?.slice(0, 64) || null,
    targetId: sp.get("target")?.slice(0, 128) || null,
    outcome: (OUTCOMES as readonly string[]).includes(o ?? "") ? (o as AuditOutcome) : null,
  });
  return json({ page, pageSize, ...result });
});
