import { ROOM_CODE_REGEX } from "@chor-police/shared";
import { adminRoute } from "@/lib/admin/guard";
import { errorJson, json } from "@/lib/admin/http";
import { getLiveRoom } from "@/lib/admin/realtime";

/**
 * Room details: the live sanitized snapshot when the room is open, plus its stored history
 * (room rows sharing this code and their matches). Codes are reused over time, so history is
 * grouped per room id.
 */
export const GET = adminRoute<{ code: string }>({ permission: "rooms:view" }, async (_req, ctx, { code }) => {
  const c = code.toUpperCase();
  if (!ROOM_CODE_REGEX.test(c)) return errorJson(400, "invalid_code");
  const [live, history] = await Promise.all([
    getLiveRoom(c),
    ctx.db.gameRoom.findMany({
      where: { code: c },
      orderBy: { createdAt: "desc" },
      take: 10,
      select: {
        id: true,
        createdAt: true,
        closedAt: true,
        closeReason: true,
        isPublic: true,
        matches: {
          orderBy: { startedAt: "desc" },
          take: 10,
          select: {
            id: true,
            status: true,
            endReason: true,
            totalRounds: true,
            startedAt: true,
            completedAt: true,
            _count: { select: { rounds: true } },
            participants: {
              orderBy: { seat: "asc" },
              select: { seat: true, displayName: true, playerKey: true, isBot: true, finalScore: true, finalRank: true, isWinner: true },
            },
          },
        },
      },
    }),
  ]);
  if (!live && history.length === 0) return errorJson(404, "not_found");
  return json({
    live,
    history: history.map((r) => ({
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      closedAt: r.closedAt?.toISOString() ?? null,
      closeReason: r.closeReason,
      isPublic: r.isPublic,
      matches: r.matches.map((m) => ({
        id: m.id,
        status: m.status,
        endReason: m.endReason,
        totalRounds: m.totalRounds,
        roundsPlayed: m._count.rounds,
        startedAt: m.startedAt.toISOString(),
        endedAt: m.completedAt?.toISOString() ?? null,
        participants: m.participants.map((p) => ({
          seat: p.seat,
          name: p.displayName,
          guestId: p.isBot ? null : p.playerKey,
          isBot: p.isBot,
          // Final results are public once the match is over.
          finalScore: m.status === "COMPLETED" ? p.finalScore : null,
          finalRank: m.status === "COMPLETED" ? p.finalRank : null,
          isWinner: m.status === "COMPLETED" ? p.isWinner : null,
        })),
      })),
    })),
  });
});
