import { z } from "zod";
import { hasPermission, ROOM_CODE_REGEX } from "@chor-police/shared";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json, readJson } from "@/lib/admin/http";
import { closeLiveRoom } from "@/lib/admin/realtime";

const body = z.object({
  reason: z.string().trim().min(3).max(300),
  /** Typed confirmation: must equal the room code. */
  confirm: z.string(),
});

/**
 * Close a room. Moderators may only close rooms with no connected human (abandoned); Admins and
 * Super Admins may close any room. Closing ends an in-progress match as ABANDONED — no scores,
 * roles or results are altered.
 */
export const POST = adminRoute<{ code: string }>(
  { mutate: true, permission: "rooms:close-abandoned" },
  async (req, ctx, { code }) => {
    const c = code.toUpperCase();
    if (!ROOM_CODE_REGEX.test(c)) return errorJson(400, "invalid_code");
    const parsed = body.safeParse(await readJson(req, 2048));
    if (!parsed.success) return errorJson(400, "invalid_payload");
    if (parsed.data.confirm.trim().toUpperCase() !== c) return errorJson(400, "confirmation_mismatch");

    const onlyIfAbandoned = !hasPermission(ctx.admin.role, "rooms:close");
    const result = await closeLiveRoom(c, { reason: parsed.data.reason, onlyIfAbandoned, actor: ctx.admin.email });
    await ctx.audit({
      action: "room.close",
      targetType: "room",
      targetId: c,
      outcome: result.ok ? "success" : result.reason === "not_abandoned" ? "denied" : "failure",
      details: { reason: parsed.data.reason, onlyIfAbandoned, result: result.ok ? "closed" : result.reason },
    });
    if (result.ok) return json({ ok: true });
    if (result.reason === "not_abandoned")
      return errorJson(409, "not_abandoned", { message: "Moderators can only close rooms with no connected players" });
    if (result.reason === "not_found") return errorJson(404, "not_found");
    return errorJson(503, "realtime_unavailable");
  },
);
