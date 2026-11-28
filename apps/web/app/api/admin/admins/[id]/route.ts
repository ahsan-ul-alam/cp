import { z } from "zod";
import { revokeAdminSessions, toAdminDto } from "@chor-police/database";
import { ADMIN_ROLES } from "@chor-police/shared";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";

const body = z
  .object({
    role: z.enum(ADMIN_ROLES).optional(),
    status: z.enum(["ACTIVE", "DISABLED"]).optional(),
    revokeSessions: z.literal(true).optional(),
    reason: z.string().trim().max(300).optional(),
    /** Typed confirmation: the target's e-mail address. */
    confirm: z.string(),
  })
  .refine((b) => b.role || b.status || b.revokeSessions, "nothing to change");

export const PATCH = adminRoute<{ id: string }>(
  { mutate: true, permission: "admins:manage" },
  async (req, ctx, { id }) => {
    const parsed = body.safeParse(await readJson(req, 2048));
    if (!parsed.success) return errorJson(400, "invalid_payload");
    const d = parsed.data;
    const target = await ctx.db.adminAccount.findUnique({ where: { id } });
    if (!target) return errorJson(404, "not_found");
    if (d.confirm.trim().toLowerCase() !== target.email) return errorJson(400, "confirmation_mismatch");
    if (target.id === ctx.admin.id && (d.role || d.status))
      return errorJson(400, "cannot_change_self", { message: "Use another Super Admin to change your own role or status" });

    const demotesSuper =
      target.role === "SUPER_ADMIN" &&
      target.status === "ACTIVE" &&
      ((d.role && d.role !== "SUPER_ADMIN") || d.status === "DISABLED");
    if (demotesSuper) {
      const supers = await ctx.db.adminAccount.count({ where: { role: "SUPER_ADMIN", status: "ACTIVE" } });
      if (supers <= 1) return errorJson(400, "last_super_admin", { message: "At least one active Super Admin must remain" });
    }

    const updated =
      d.role || d.status
        ? await ctx.db.adminAccount.update({
            where: { id },
            data: { ...(d.role ? { role: d.role } : {}), ...(d.status ? { status: d.status } : {}) },
          })
        : target;
    // Role or status changes take effect immediately: existing sessions are revoked.
    const revoked = d.revokeSessions || d.role || d.status === "DISABLED" ? await revokeAdminSessions(ctx.db, id) : 0;
    await ctx.audit({
      action: "admin.update",
      targetType: "admin",
      targetId: id,
      details: {
        email: target.email,
        ...(d.reason ? { reason: d.reason } : {}),
        ...(d.role ? { role: { from: target.role, to: d.role } } : {}),
        ...(d.status ? { status: { from: target.status, to: d.status } } : {}),
        sessionsRevoked: revoked,
      },
    });
    return json({ admin: toAdminDto(updated), sessionsRevoked: revoked });
  },
);
