import { z } from "zod";
import { revokeAdminSessions } from "@chor-police/database";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";

export const GET = adminRoute({}, async (_req, ctx) => {
  const sessions = await ctx.db.adminSession.findMany({
    where: { adminId: ctx.admin.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
    take: 20,
    select: { id: true, createdAt: true, lastSeenAt: true, expiresAt: true, userAgent: true, ip: true },
  });
  return json({
    sessions: sessions.map((s) => ({
      ...s,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.id === ctx.session.id,
    })),
  });
});

const body = z.object({ action: z.literal("revoke-others") });

export const POST = adminRoute({ mutate: true }, async (req, ctx) => {
  if (!body.safeParse(await readJson(req, 512)).success) return errorJson(400, "invalid_payload");
  const count = await revokeAdminSessions(ctx.db, ctx.admin.id, ctx.session.id);
  await ctx.audit({ action: "account.sessions.revoke_others", details: { count } });
  return json({ ok: true, revoked: count });
});
