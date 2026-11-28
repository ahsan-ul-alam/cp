/**
 * Player directory for the admin panel. Guest identities are pseudonymous: the panel shows the
 * opaque id, the nickname the player chose and gameplay statistics — never the reconnect token
 * (or its hash), never an IP address.
 */
import type { Db } from "./client";
import type { GuestStatus, Prisma } from "../generated/prisma/client";
import { join, num, numOrNull, sql } from "./sql";
import { listModerationForGuest } from "./moderation";

export const PLAYER_SORTS = ["lastActive", "firstSeen", "games", "points"] as const;
export type PlayerSort = (typeof PLAYER_SORTS)[number];

export interface PlayerListQuery {
  page: number;
  pageSize: number;
  search?: string | null;
  status?: GuestStatus | null;
  sort?: PlayerSort;
  /** When set, only these guest ids are returned (e.g. the currently online ones). */
  onlyIds?: string[] | null;
  /** Only identities that have played at least one online match. */
  playedOnly?: boolean;
}

export interface PlayerListRow {
  guestId: string;
  nickname: string | null;
  avatar: string | null;
  firstSeen: string;
  lastActive: string;
  status: GuestStatus;
  suspendedUntil: string | null;
  gamesPlayed: number;
  gamesWon: number;
  winRate: number | null;
  roundsPlayed: number;
  totalPoints: number;
  sessions: number;
  avgSessionSec: number | null;
}

const safeSelect = {
  id: true,
  createdAt: true,
  lastSeenAt: true,
  status: true,
  suspendedUntil: true,
  statusReason: true,
  statusChangedAt: true,
  profile: { select: { nickname: true, avatar: true, showOnLeaderboard: true, statistics: true } },
} satisfies Prisma.GuestIdentitySelect;

export async function listPlayers(db: Db, q: PlayerListQuery) {
  const search = q.search?.trim().slice(0, 64);
  const where: Prisma.GuestIdentityWhereInput = {
    ...(q.status ? { status: q.status } : {}),
    ...(q.onlyIds ? { id: { in: q.onlyIds.slice(0, 5000) } } : {}),
    ...(q.playedOnly ? { profile: { statistics: { gamesPlayed: { gt: 0 } } } } : {}),
    ...(search
      ? {
          OR: [
            { id: { startsWith: search } },
            { profile: { nickname: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.GuestIdentityOrderByWithRelationInput[] =
    q.sort === "firstSeen"
      ? [{ createdAt: "desc" }]
      : q.sort === "games"
        ? [{ profile: { statistics: { gamesPlayed: "desc" } } }, { lastSeenAt: "desc" }]
        : q.sort === "points"
          ? [{ profile: { statistics: { totalPoints: "desc" } } }, { lastSeenAt: "desc" }]
          : [{ lastSeenAt: "desc" }];

  const [total, rows] = await Promise.all([
    db.guestIdentity.count({ where }),
    db.guestIdentity.findMany({
      where,
      orderBy,
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: safeSelect,
    }),
  ]);

  const sessionStats = new Map<string, { n: number; avg: number | null }>();
  if (rows.length > 0) {
    const agg = await db.$queryRaw<{ guestId: string; n: bigint; avg: unknown }[]>(sql`
      SELECT "guestId", count(*) AS n,
        avg(EXTRACT(EPOCH FROM (COALESCE("endedAt", "lastSeenAt") - "startedAt"))) AS avg
      FROM "PlayerSession" WHERE "guestId" IN (${join(rows.map((r) => r.id))})
      GROUP BY "guestId"`);
    for (const a of agg) sessionStats.set(a.guestId, { n: num(a.n), avg: numOrNull(a.avg) });
  }

  return {
    total,
    rows: rows.map((r): PlayerListRow => {
      const s = r.profile?.statistics;
      const ss = sessionStats.get(r.id);
      return {
        guestId: r.id,
        nickname: r.profile?.nickname ?? null,
        avatar: r.profile?.avatar ?? null,
        firstSeen: r.createdAt.toISOString(),
        lastActive: r.lastSeenAt.toISOString(),
        status: r.status,
        suspendedUntil: r.suspendedUntil?.toISOString() ?? null,
        gamesPlayed: s?.gamesPlayed ?? 0,
        gamesWon: s?.gamesWon ?? 0,
        winRate: s && s.gamesPlayed > 0 ? Math.round((s.gamesWon / s.gamesPlayed) * 1000) / 1000 : null,
        roundsPlayed: s?.roundsPlayed ?? 0,
        totalPoints: s ? Number(s.totalPoints) : 0,
        sessions: ss?.n ?? 0,
        avgSessionSec: ss?.avg === null || ss?.avg === undefined ? null : Math.round(ss.avg),
      };
    }),
  };
}

export async function getPlayerDetail(db: Db, guestId: string) {
  const g = await db.guestIdentity.findUnique({ where: { id: guestId }, select: safeSelect });
  if (!g) return null;
  const s = g.profile?.statistics ?? null;

  const [sessionAgg, recentSessions, matches, roomCount, moderation, daily] = await Promise.all([
    db.$queryRaw<Record<string, unknown>[]>(sql`
      SELECT count(*) AS n,
        avg(EXTRACT(EPOCH FROM (COALESCE("endedAt", "lastSeenAt") - "startedAt"))) AS avg,
        sum(EXTRACT(EPOCH FROM (COALESCE("endedAt", "lastSeenAt") - "startedAt"))) AS total,
        COALESCE(sum(reconnects), 0) AS reconnects, COALESCE(sum(connections), 0) AS connections
      FROM "PlayerSession" WHERE "guestId" = ${guestId}`),
    db.playerSession.findMany({
      where: { guestId },
      orderBy: { startedAt: "desc" },
      take: 15,
      select: { id: true, startedAt: true, lastSeenAt: true, endedAt: true, connections: true, reconnects: true, instanceId: true },
    }),
    db.matchParticipant.findMany({
      where: { playerKey: guestId, isBot: false },
      orderBy: { match: { startedAt: "desc" } },
      take: 25,
      select: {
        seat: true,
        finalScore: true,
        finalRank: true,
        isWinner: true,
        displayName: true,
        match: {
          select: {
            id: true,
            status: true,
            endReason: true,
            totalRounds: true,
            startedAt: true,
            completedAt: true,
            room: { select: { id: true, code: true } },
            _count: { select: { rounds: true } },
          },
        },
      },
    }),
    db.$queryRaw<{ rooms: bigint; matches: bigint }[]>(sql`
      SELECT count(DISTINCT m."roomId") AS rooms, count(*) AS matches
      FROM "MatchParticipant" mp JOIN "GameMatch" m ON m.id = mp."matchId"
      WHERE mp."playerKey" = ${guestId} AND NOT mp."isBot"`),
    listModerationForGuest(db, guestId, 25),
    db.$queryRaw<{ d: Date; n: bigint }[]>(sql`
      SELECT date_trunc('day', "startedAt") AS d, count(*) AS n FROM "PlayerSession"
      WHERE "guestId" = ${guestId} AND "startedAt" >= now() AT TIME ZONE 'UTC' - interval '30 days'
      GROUP BY 1 ORDER BY 1`),
  ]);
  const agg = sessionAgg[0] ?? {};
  const rc = roomCount[0];

  return {
    identity: {
      guestId: g.id,
      firstSeen: g.createdAt.toISOString(),
      lastActive: g.lastSeenAt.toISOString(),
      status: g.status,
      statusReason: g.statusReason,
      statusChangedAt: g.statusChangedAt?.toISOString() ?? null,
      suspendedUntil: g.suspendedUntil?.toISOString() ?? null,
    },
    profile: g.profile
      ? { nickname: g.profile.nickname, avatar: g.profile.avatar, showOnLeaderboard: g.profile.showOnLeaderboard }
      : null,
    stats: s
      ? {
          gamesPlayed: s.gamesPlayed,
          gamesWon: s.gamesWon,
          winRate: s.gamesPlayed > 0 ? Math.round((s.gamesWon / s.gamesPlayed) * 1000) / 1000 : null,
          roundsPlayed: s.roundsPlayed,
          totalPoints: Number(s.totalPoints),
          highestMatchScore: s.highestMatchScore,
          correctGuesses: s.correctGuesses,
          incorrectGuesses: s.incorrectGuesses,
          // Historical, already-revealed role tallies (never a live assignment).
          roleCounts: { babu: s.timesBabu, police: s.timesPolice, dakat: s.timesDakat, chor: s.timesChor },
        }
      : null,
    sessions: {
      count: num(agg.n),
      avgDurationSec: numOrNull(agg.avg) === null ? null : Math.round(num(agg.avg)),
      totalDurationSec: Math.round(num(agg.total)),
      reconnects: num(agg.reconnects),
      connections: num(agg.connections),
      recent: recentSessions.map((x) => ({
        id: x.id,
        startedAt: x.startedAt.toISOString(),
        endedAt: x.endedAt?.toISOString() ?? null,
        lastSeenAt: x.lastSeenAt.toISOString(),
        connections: x.connections,
        reconnects: x.reconnects,
        instanceId: x.instanceId,
      })),
      perDay: daily.map((d) => ({ day: d.d.toISOString().slice(0, 10), sessions: num(d.n) })),
    },
    participation: {
      onlineMatches: num(rc?.matches),
      rooms: num(rc?.rooms),
      // Only online play is attributable to a guest identity. Bot / local matches are reported
      // by an unlinked browser analytics id and cannot be tied to a player.
      modeUsage: { online: num(rc?.matches), bots: null, local: null },
    },
    matches: matches.map((p) => ({
      matchId: p.match.id,
      roomId: p.match.room.id,
      roomCode: p.match.room.code,
      status: p.match.status,
      endReason: p.match.endReason,
      startedAt: p.match.startedAt.toISOString(),
      endedAt: p.match.completedAt?.toISOString() ?? null,
      totalRounds: p.match.totalRounds,
      roundsPlayed: p.match._count.rounds,
      seat: p.seat,
      displayName: p.displayName,
      finalScore: p.match.status === "COMPLETED" ? p.finalScore : null,
      finalRank: p.match.status === "COMPLETED" ? p.finalRank : null,
      isWinner: p.match.status === "COMPLETED" ? p.isWinner : null,
    })),
    moderation,
  };
}

export type PlayerDetail = NonNullable<Awaited<ReturnType<typeof getPlayerDetail>>>;
