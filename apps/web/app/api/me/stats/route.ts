import { connection } from "next/server";
import { z } from "zod";
import {
  getPrisma,
  getStatsForGuest,
  setLeaderboardVisibility,
  verifyGuest,
} from "@chor-police/database";

const body = z.object({
  guestId: z.string().regex(/^g_[A-Za-z0-9_-]{16,40}$/),
  token: z.string().regex(/^[A-Za-z0-9_-]{40,64}$/),
  showOnLeaderboard: z.boolean().optional(),
});

/**
 * Private stats for the browser's own guest identity. The reconnect token proves ownership,
 * so nobody can read or change another player's profile by guessing an id.
 */
export async function POST(request: Request) {
  await connection();
  const db = getPrisma();
  if (!db) return Response.json({ available: false }, { status: 200 });
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }
  const parsed = body.safeParse(json);
  if (!parsed.success) return Response.json({ error: "invalid payload" }, { status: 400 });
  const { guestId, token, showOnLeaderboard } = parsed.data;
  try {
    if (!(await verifyGuest(db, guestId, token)))
      return Response.json({ error: "unauthorized" }, { status: 401 });
    if (showOnLeaderboard !== undefined)
      await setLeaderboardVisibility(db, guestId, showOnLeaderboard);
    const stats = await getStatsForGuest(db, guestId);
    return Response.json({ available: true, stats }, { headers: { "cache-control": "no-store" } });
  } catch (err) {
    console.error("stats query failed", err);
    return Response.json({ available: false }, { status: 503 });
  }
}
