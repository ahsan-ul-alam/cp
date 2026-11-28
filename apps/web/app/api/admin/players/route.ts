import { listPlayers, PLAYER_SORTS, type PlayerSort } from "@chor-police/database";
import { GUEST_STATUSES, type GuestStatus } from "@chor-police/shared";
import { adminRoute, intParam } from "@/lib/admin/guard";
import { json } from "@/lib/admin/http";
import { getLiveOverview } from "@/lib/admin/realtime";

/** Searchable, paginated guest directory with live online status. */
export const GET = adminRoute({ permission: "players:view" }, async (req, ctx) => {
  const sp = req.nextUrl.searchParams;
  const page = intParam(sp.get("page"), 1, 1, 10_000);
  const pageSize = intParam(sp.get("pageSize"), 25, 5, 100);
  const statusParam = sp.get("status");
  const status = (GUEST_STATUSES as readonly string[]).includes(statusParam ?? "") ? (statusParam as GuestStatus) : null;
  const sortParam = sp.get("sort");
  const sort = (PLAYER_SORTS as readonly string[]).includes(sortParam ?? "") ? (sortParam as PlayerSort) : "lastActive";
  const onlineOnly = sp.get("online") === "1";

  const live = await getLiveOverview();
  const online = live.instancesReachable > 0 ? live.onlineGuestIds : null;
  const result = await listPlayers(ctx.db, {
    page,
    pageSize,
    search: sp.get("q"),
    status,
    sort,
    playedOnly: sp.get("played") === "1",
    onlyIds: onlineOnly ? [...(online ?? [])] : null,
  });
  return json({
    page,
    pageSize,
    total: result.total,
    presenceKnown: online !== null,
    rows: result.rows.map((r) => ({ ...r, online: online ? online.has(r.guestId) : null })),
  });
});
