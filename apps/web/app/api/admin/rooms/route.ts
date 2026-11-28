import { adminRoute } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";
import { getLiveRooms } from "@/lib/admin/realtime";

/** Live rooms across all realtime instances (sanitized snapshots: no roles, no tokens). */
export const GET = adminRoute({ permission: "rooms:view" }, async () => {
  const live = await getLiveRooms();
  return json({ generatedAt: new Date().toISOString(), ...live });
});
