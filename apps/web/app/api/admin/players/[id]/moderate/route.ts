import { z } from "zod";
import { ModerationError, revokeGuestToken, setGuestStatus } from "@chor-police/database";
import { hasPermission } from "@chor-police/shared";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";
import { pushGuestModeration } from "@/lib/admin/realtime";

const GUEST_ID_RE = /^g_[A-Za-z0-9_-]{16,40}$/;

const body = z.object({
  action: z.enum(["suspend", "restore", "disable", "revoke"]),
  reason: z.string().trim().min(3).max(500),
  /** Suspension length; omitted = until restored. */
  durationHours: z.number().int().min(1).max(24 * 365).optional(),
  /** Typed confirmation: must equal the action in upper case (e.g. "SUSPEND"). */
  confirm: z.string(),
});

/**
 * Moderation of a pseudonymous guest identity. Never touches scores, roles or results: a
 * suspended/disabled identity simply cannot connect, and a player removed mid-match has their
 * seat taken over by a bot exactly as if they had disconnected.
 */
export const POST = adminRoute<{ id: string }>(
  { mutate: true, permission: "players:moderate" },
  async (req, ctx, { id }) => {
    if (!GUEST_ID_RE.test(id)) return errorJson(400, "invalid_id");
    const parsed = body.safeParse(await readJson(req, 4096));
    if (!parsed.success) return errorJson(400, "invalid_payload");
    const d = parsed.data;
    if (d.confirm.trim().toUpperCase() !== d.action.toUpperCase()) return errorJson(400, "confirmation_mismatch");

    const guest = await ctx.db.guestIdentity.findUnique({ where: { id }, select: { status: true } });
    if (!guest) return errorJson(404, "not_found");
    // Disabling, or lifting a disable, needs the stronger permission.
    const needsDisable = d.action === "disable" || (d.action === "restore" && guest.status === "DISABLED");
    if (needsDisable && !hasPermission(ctx.admin.role, "players:disable")) {
      await ctx.audit({
        action: `player.${d.action}`,
        targetType: "guest",
        targetId: id,
        outcome: "denied",
        details: { permission: "players:disable" },
      });
      return errorJson(403, "forbidden", { permission: "players:disable" });
    }

    try {
      let status: "ACTIVE" | "SUSPENDED" | "DISABLED" = guest.status;
      let until: Date | null = null;
      if (d.action === "revoke") {
        await revokeGuestToken(ctx.db, { guestId: id, reason: d.reason, adminId: ctx.admin.id });
      } else {
        status = d.action === "suspend" ? "SUSPENDED" : d.action === "disable" ? "DISABLED" : "ACTIVE";
        until = d.action === "suspend" && d.durationHours ? new Date(Date.now() + d.durationHours * 3_600_000) : null;
        await setGuestStatus(ctx.db, { guestId: id, status, reason: d.reason, adminId: ctx.admin.id, until });
      }
      const pushed = await pushGuestModeration(id, {
        status,
        suspendedUntil: until?.toISOString() ?? null,
        disconnect: d.action !== "restore",
        tokenRevoked: d.action === "revoke",
      });
      await ctx.audit({
        action: `player.${d.action}`,
        targetType: "guest",
        targetId: id,
        details: {
          reason: d.reason,
          previousStatus: guest.status,
          status,
          until: until?.toISOString() ?? null,
          instancesNotified: pushed.instancesNotified,
          instancesTotal: pushed.instancesTotal,
          socketsClosed: pushed.socketsClosed,
        },
      });
      return json({ ok: true, status, suspendedUntil: until?.toISOString() ?? null, realtime: pushed });
    } catch (err) {
      if (err instanceof ModerationError) return errorJson(400, "invalid_request", { message: err.message });
      throw err;
    }
  },
);
