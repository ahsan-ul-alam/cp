import { connection, type NextRequest } from "next/server";
import { getLeaderboard, getPrisma, type LeaderboardSort } from "@chor-police/database";

const SORTS: LeaderboardSort[] = ["points", "wins", "best"];

/** Public global leaderboard: nickname, avatar and aggregate stats only (opt-in profiles). */
export async function GET(request: NextRequest) {
  await connection();
  const db = getPrisma();
  if (!db)
    return Response.json(
      { available: false, entries: [] },
      { headers: { "cache-control": "no-store" } },
    );
  const sortParam = request.nextUrl.searchParams.get("sort") as LeaderboardSort | null;
  const sort = sortParam && SORTS.includes(sortParam) ? sortParam : "points";
  try {
    const entries = await getLeaderboard(db, sort, 50);
    return Response.json(
      { available: true, sort, entries },
      { headers: { "cache-control": "public, max-age=30" } },
    );
  } catch (err) {
    console.error("leaderboard query failed", err);
    return Response.json({ available: false, entries: [] }, { status: 503 });
  }
}
