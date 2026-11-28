import { createHash, timingSafeEqual } from "node:crypto";
import type { Db } from "./client";
import { Role, GuessOutcome } from "../generated/prisma/client";

export type RoleName = "babu" | "police" | "dakat" | "chor";

const ROLE_TO_DB: Record<RoleName, Role> = {
  babu: Role.BABU,
  police: Role.POLICE,
  dakat: Role.DAKAT,
  chor: Role.CHOR,
};

/** SHA-256 hex of a reconnect token. Tokens are 256-bit random values, so a fast hash is fine. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function tokenMatches(token: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashToken(token), "hex");
  const expected = Buffer.from(expectedHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ---- Guest identities -----------------------------------------------------------------------

export async function saveGuestIdentity(db: Db, guestId: string, tokenHash: string): Promise<void> {
  await db.guestIdentity.upsert({
    where: { id: guestId },
    create: { id: guestId, tokenHash },
    update: { lastSeenAt: new Date() },
  });
}

export async function findGuestTokenHash(db: Db, guestId: string): Promise<string | null> {
  const row = await db.guestIdentity.findUnique({
    where: { id: guestId },
    select: { tokenHash: true },
  });
  return row?.tokenHash ?? null;
}

export async function verifyGuest(db: Db, guestId: string, token: string): Promise<boolean> {
  const hash = await findGuestTokenHash(db, guestId);
  return hash !== null && tokenMatches(token, hash);
}

// ---- Match persistence ----------------------------------------------------------------------

export interface MatchStartRecord {
  matchId: string;
  /** Live room id. When given, the match is attached to that GameRoom row (created if missing). */
  roomId?: string;
  roomCreatedAt?: Date;
  roomCode: string;
  isPublic: boolean;
  startedAt: Date;
  settings: {
    totalRounds: number;
    guessTimerSec: number;
    animationSpeed: string;
    skipCinematics: boolean;
    roleLanguage: string;
    isPublic: boolean;
    rules: unknown;
  };
  participants: Array<{
    seat: number;
    playerKey: string;
    name: string;
    avatar: string;
    isBot: boolean;
  }>;
}

export async function recordMatchStart(db: Db, rec: MatchStartRecord): Promise<void> {
  await db.$transaction(async (tx) => {
    const room = rec.roomId
      ? await tx.gameRoom.upsert({
          where: { id: rec.roomId },
          create: {
            id: rec.roomId,
            code: rec.roomCode,
            isPublic: rec.isPublic,
            ...(rec.roomCreatedAt ? { createdAt: rec.roomCreatedAt } : {}),
          },
          update: {},
        })
      : await tx.gameRoom.create({ data: { code: rec.roomCode, isPublic: rec.isPublic } });
    await tx.gameMatch.create({
      data: {
        id: rec.matchId,
        roomId: room.id,
        totalRounds: rec.settings.totalRounds,
        startedAt: rec.startedAt,
        settings: {
          create: {
            totalRounds: rec.settings.totalRounds,
            guessTimerSec: rec.settings.guessTimerSec,
            animationSpeed: rec.settings.animationSpeed,
            skipCinematics: rec.settings.skipCinematics,
            roleLanguage: rec.settings.roleLanguage,
            isPublic: rec.settings.isPublic,
            rules: rec.settings.rules as object,
          },
        },
      },
    });
    for (const p of rec.participants) {
      let profileId: string | null = null;
      if (!p.isBot) {
        // Only guests with a stored identity get a profile (bots and unknown ids don't).
        const guest = await tx.guestIdentity.findUnique({
          where: { id: p.playerKey },
          select: { id: true },
        });
        if (guest) {
          const profile = await tx.playerProfile.upsert({
            where: { guestId: p.playerKey },
            create: { guestId: p.playerKey, nickname: p.name, avatar: p.avatar },
            update: { nickname: p.name, avatar: p.avatar },
          });
          profileId = profile.id;
        }
      }
      await tx.matchParticipant.create({
        data: {
          matchId: rec.matchId,
          seat: p.seat,
          playerKey: p.playerKey,
          profileId,
          displayName: p.name,
          avatar: p.avatar,
          isBot: p.isBot,
        },
      });
    }
  });
}

export interface RoundRecord {
  matchId: string;
  number: number;
  outcome: "correct" | "incorrect";
  startedAt: Date;
  endedAt: Date;
  assignments: Record<string, RoleName>;
  policeKey: string;
  targetKey: string | null;
  correct: boolean;
  timedOut: boolean;
  points: Record<string, number>;
  totalsAfter: Record<string, number>;
}

/** Persist a resolved round. Idempotent on (matchId, number). */
export async function recordRound(db: Db, rec: RoundRecord): Promise<void> {
  const participants = await db.matchParticipant.findMany({
    where: { matchId: rec.matchId },
    select: { id: true, playerKey: true },
  });
  const idOf = new Map(participants.map((p) => [p.playerKey, p.id]));
  const pid = (key: string) => {
    const id = idOf.get(key);
    if (!id) throw new Error(`Unknown participant ${key} for match ${rec.matchId}`);
    return id;
  };
  const existing = await db.gameRound.findUnique({
    where: { matchId_number: { matchId: rec.matchId, number: rec.number } },
    select: { id: true },
  });
  if (existing) return;
  await db.gameRound.create({
    data: {
      matchId: rec.matchId,
      number: rec.number,
      outcome: rec.outcome === "correct" ? GuessOutcome.CORRECT : GuessOutcome.INCORRECT,
      startedAt: rec.startedAt,
      endedAt: rec.endedAt,
      assignments: {
        create: Object.entries(rec.assignments).map(([key, role]) => ({
          participantId: pid(key),
          role: ROLE_TO_DB[role],
        })),
      },
      guess: {
        create: {
          policeParticipantId: pid(rec.policeKey),
          targetParticipantId: rec.targetKey ? pid(rec.targetKey) : null,
          correct: rec.correct,
          timedOut: rec.timedOut,
          submittedAt: rec.endedAt,
        },
      },
      scores: {
        create: Object.entries(rec.points).map(([key, points]) => ({
          participantId: pid(key),
          points,
          totalAfter: rec.totalsAfter[key] ?? points,
        })),
      },
    },
  });
}

export interface MatchCompletionRecord {
  matchId: string;
  completedAt: Date;
  standings: Array<{ playerKey: string; total: number; rank: number; isWinner: boolean }>;
  stats: Array<{
    playerKey: string;
    roundsPlayed: number;
    roleCounts: Record<RoleName, number>;
    correctGuesses: number;
    incorrectGuesses: number;
    total: number;
  }>;
}

/** Mark a match completed and roll its numbers into each human's lifetime statistics. Idempotent. */
export async function recordMatchCompletion(db: Db, rec: MatchCompletionRecord): Promise<void> {
  await db.$transaction(async (tx) => {
    const updated = await tx.gameMatch.updateMany({
      where: { id: rec.matchId, status: "IN_PROGRESS" },
      data: { status: "COMPLETED", completedAt: rec.completedAt },
    });
    if (updated.count === 0) return; // already completed (or unknown) → don't double count
    const participants = await tx.matchParticipant.findMany({ where: { matchId: rec.matchId } });
    const byKey = new Map(participants.map((p) => [p.playerKey, p]));
    for (const s of rec.standings) {
      const p = byKey.get(s.playerKey);
      if (!p) continue;
      await tx.matchParticipant.update({
        where: { id: p.id },
        data: { finalScore: s.total, finalRank: s.rank, isWinner: s.isWinner },
      });
    }
    for (const st of rec.stats) {
      const p = byKey.get(st.playerKey);
      if (!p?.profileId || p.isBot) continue;
      const won = rec.standings.find((s) => s.playerKey === st.playerKey)?.isWinner ?? false;
      const current = await tx.playerStatistics.findUnique({ where: { profileId: p.profileId } });
      const inc = {
        gamesPlayed: { increment: 1 },
        gamesWon: { increment: won ? 1 : 0 },
        roundsPlayed: { increment: st.roundsPlayed },
        correctGuesses: { increment: st.correctGuesses },
        incorrectGuesses: { increment: st.incorrectGuesses },
        timesBabu: { increment: st.roleCounts.babu },
        timesPolice: { increment: st.roleCounts.police },
        timesDakat: { increment: st.roleCounts.dakat },
        timesChor: { increment: st.roleCounts.chor },
        totalPoints: { increment: BigInt(st.total) },
      };
      if (current) {
        await tx.playerStatistics.update({
          where: { profileId: p.profileId },
          data: { ...inc, highestMatchScore: Math.max(current.highestMatchScore, st.total) },
        });
      } else {
        await tx.playerStatistics.create({
          data: {
            profileId: p.profileId,
            gamesPlayed: 1,
            gamesWon: won ? 1 : 0,
            roundsPlayed: st.roundsPlayed,
            correctGuesses: st.correctGuesses,
            incorrectGuesses: st.incorrectGuesses,
            timesBabu: st.roleCounts.babu,
            timesPolice: st.roleCounts.police,
            timesDakat: st.roleCounts.dakat,
            timesChor: st.roleCounts.chor,
            highestMatchScore: Math.max(0, st.total),
            totalPoints: BigInt(st.total),
          },
        });
      }
    }
  });
}

/** Matches stuck IN_PROGRESS since before `startedBefore` (crash leftovers) → ABANDONED. */
export async function abandonStaleMatches(db: Db, startedBefore: Date): Promise<number> {
  const res = await db.gameMatch.updateMany({
    where: { status: "IN_PROGRESS", startedAt: { lt: startedBefore } },
    data: { status: "ABANDONED", completedAt: new Date() },
  });
  return res.count;
}

export async function markMatchAbandoned(
  db: Db,
  matchId: string,
  reason = "abandoned",
): Promise<void> {
  await db.gameMatch.updateMany({
    where: { id: matchId, status: "IN_PROGRESS" },
    data: { status: "ABANDONED", completedAt: new Date(), endReason: reason.slice(0, 32) },
  });
}

// ---- Read models ----------------------------------------------------------------------------

export interface PlayerStatsDto {
  nickname: string;
  avatar: string;
  gamesPlayed: number;
  gamesWon: number;
  winRate: number;
  roundsPlayed: number;
  correctGuesses: number;
  incorrectGuesses: number;
  roleCounts: Record<RoleName, number>;
  highestMatchScore: number;
  totalPoints: number;
}

type StatsRow = {
  gamesPlayed: number;
  gamesWon: number;
  roundsPlayed: number;
  correctGuesses: number;
  incorrectGuesses: number;
  timesBabu: number;
  timesPolice: number;
  timesDakat: number;
  timesChor: number;
  highestMatchScore: number;
  totalPoints: bigint;
};

function toDto(profile: { nickname: string; avatar: string }, s: StatsRow): PlayerStatsDto {
  return {
    nickname: profile.nickname,
    avatar: profile.avatar,
    gamesPlayed: s.gamesPlayed,
    gamesWon: s.gamesWon,
    winRate: s.gamesPlayed > 0 ? s.gamesWon / s.gamesPlayed : 0,
    roundsPlayed: s.roundsPlayed,
    correctGuesses: s.correctGuesses,
    incorrectGuesses: s.incorrectGuesses,
    roleCounts: {
      babu: s.timesBabu,
      police: s.timesPolice,
      dakat: s.timesDakat,
      chor: s.timesChor,
    },
    highestMatchScore: s.highestMatchScore,
    totalPoints: Number(s.totalPoints),
  };
}

export type LeaderboardSort = "points" | "wins" | "best";

export async function getLeaderboard(
  db: Db,
  sort: LeaderboardSort,
  limit = 50,
): Promise<PlayerStatsDto[]> {
  const orderBy =
    sort === "wins"
      ? [{ gamesWon: "desc" as const }, { totalPoints: "desc" as const }]
      : sort === "best"
        ? [{ highestMatchScore: "desc" as const }, { gamesWon: "desc" as const }]
        : [{ totalPoints: "desc" as const }, { gamesWon: "desc" as const }];
  const rows = await db.playerStatistics.findMany({
    where: { profile: { showOnLeaderboard: true }, gamesPlayed: { gt: 0 } },
    orderBy,
    take: Math.min(Math.max(limit, 1), 100),
    include: { profile: { select: { nickname: true, avatar: true } } },
  });
  return rows.map((r) => toDto(r.profile, r));
}

export async function getStatsForGuest(db: Db, guestId: string): Promise<PlayerStatsDto | null> {
  const profile = await db.playerProfile.findUnique({
    where: { guestId },
    include: { statistics: true },
  });
  if (!profile?.statistics) return null;
  return toDto(profile, profile.statistics);
}

export async function setLeaderboardVisibility(
  db: Db,
  guestId: string,
  visible: boolean,
): Promise<void> {
  await db.playerProfile.updateMany({ where: { guestId }, data: { showOnLeaderboard: visible } });
}
