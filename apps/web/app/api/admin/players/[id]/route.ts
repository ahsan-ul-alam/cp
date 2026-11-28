import { getPlayerDetail } from "@chor-police/database";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json } from "@/lib/admin/http";
import { getLiveOverview, getLiveRooms } from "@/lib/admin/realtime";

const GUEST_ID_RE = /^g_[A-Za-z0-9_-]{16,40}$/;

export const GET = adminRoute<{ id: string }>({ permission: "players:view" }, async (_req, ctx, { id }) => {
  if (!GUEST_ID_RE.test(id)) return errorJson(400, "invalid_id");
  const [detail, live, rooms] = await Promise.all([getPlayerDetail(ctx.db, id), getLiveOverview(), getLiveRooms()]);
  if (!detail) return errorJson(404, "not_found");
  const currentRoom = rooms.rooms.find((r) => r.players.some((p) => p.id === id && !p.isBot)) ?? null;
  return json({
    ...detail,
    live: {
      known: live.instancesReachable > 0,
      online: live.instancesReachable > 0 ? live.onlineGuestIds.has(id) : null,
      room: currentRoom ? { code: currentRoom.code, status: currentRoom.status, phase: currentRoom.phase } : null,
    },
  });
});
