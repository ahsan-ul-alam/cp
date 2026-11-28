/** Creates one guest identity with a profile and statistics for the moderation E2E test. */
import { createPrismaClient } from "../packages/database/src/client";

async function main() {
  const [guestId, nickname] = process.argv.slice(2);
  if (!guestId || !nickname || !process.env.DATABASE_URL) throw new Error("usage: seed-guest <guestId> <nickname>");
  const db = createPrismaClient(process.env.DATABASE_URL);
  await db.guestIdentity.create({
    data: {
      id: guestId,
      tokenHash: "a".repeat(64),
      profile: {
        create: {
          nickname,
          avatar: "tiger",
          statistics: { create: { gamesPlayed: 3, gamesWon: 2, roundsPlayed: 15, totalPoints: 7200n, highestMatchScore: 3100 } },
        },
      },
    },
  });
  await db.$disconnect();
}

void main();
