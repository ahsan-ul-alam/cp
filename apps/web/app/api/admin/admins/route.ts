import { z } from "zod";
import { AdminInputError, createAdminAccount, toAdminDto } from "@chor-police/database";
import { ADMIN_ROLES } from "@chor-police/shared";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";

export const GET = adminRoute({ permission: "admins:manage" }, async (_req, ctx) => {
  const rows = await ctx.db.adminAccount.findMany({ orderBy: [{ status: "asc" }, { createdAt: "asc" }] });
  return json({ admins: rows.map(toAdminDto) });
});

const body = z.object({
  email: z.string().max(254),
  displayName: z.string().max(80),
  role: z.enum(ADMIN_ROLES),
  /** Initial password, communicated out of band; the new admin should change it. */
  password: z.string().max(256),
});

/** Authorized provisioning from the UI (Super Admin only). There is no public registration. */
export const POST = adminRoute({ mutate: true, permission: "admins:manage" }, async (req, ctx) => {
  const parsed = body.safeParse(await readJson(req, 4096));
  if (!parsed.success) return errorJson(400, "invalid_payload");
  try {
    const created = await createAdminAccount(ctx.db, { ...parsed.data, createdById: ctx.admin.id });
    await ctx.audit({
      action: "admin.create",
      targetType: "admin",
      targetId: created.id,
      details: { email: created.email, role: created.role },
    });
    return json({ admin: toAdminDto(created) }, { status: 201 });
  } catch (err) {
    if (err instanceof AdminInputError) return errorJson(400, "invalid_input", { message: err.message });
    throw err;
  }
});
