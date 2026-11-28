-- CreateEnum
CREATE TYPE "Role" AS ENUM ('BABU', 'POLICE', 'DAKAT', 'CHOR');

-- CreateEnum
CREATE TYPE "GuessOutcome" AS ENUM ('CORRECT', 'INCORRECT');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED', 'ABANDONED');

-- CreateTable
CREATE TABLE "GuestIdentity" (
    "id" VARCHAR(64) NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuestIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerProfile" (
    "id" TEXT NOT NULL,
    "guestId" VARCHAR(64) NOT NULL,
    "nickname" VARCHAR(40) NOT NULL,
    "avatar" VARCHAR(24) NOT NULL,
    "showOnLeaderboard" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlayerStatistics" (
    "profileId" TEXT NOT NULL,
    "gamesPlayed" INTEGER NOT NULL DEFAULT 0,
    "gamesWon" INTEGER NOT NULL DEFAULT 0,
    "roundsPlayed" INTEGER NOT NULL DEFAULT 0,
    "correctGuesses" INTEGER NOT NULL DEFAULT 0,
    "incorrectGuesses" INTEGER NOT NULL DEFAULT 0,
    "timesBabu" INTEGER NOT NULL DEFAULT 0,
    "timesPolice" INTEGER NOT NULL DEFAULT 0,
    "timesDakat" INTEGER NOT NULL DEFAULT 0,
    "timesChor" INTEGER NOT NULL DEFAULT 0,
    "highestMatchScore" INTEGER NOT NULL DEFAULT 0,
    "totalPoints" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlayerStatistics_pkey" PRIMARY KEY ("profileId")
);

-- CreateTable
CREATE TABLE "GameRoom" (
    "id" TEXT NOT NULL,
    "code" CHAR(6) NOT NULL,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "GameRoom_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameMatch" (
    "id" VARCHAR(64) NOT NULL,
    "roomId" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "totalRounds" INTEGER NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "GameMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameSettings" (
    "id" TEXT NOT NULL,
    "matchId" VARCHAR(64) NOT NULL,
    "totalRounds" INTEGER NOT NULL,
    "guessTimerSec" INTEGER NOT NULL,
    "animationSpeed" VARCHAR(12) NOT NULL,
    "skipCinematics" BOOLEAN NOT NULL,
    "roleLanguage" VARCHAR(8) NOT NULL,
    "isPublic" BOOLEAN NOT NULL,
    "rules" JSONB NOT NULL,

    CONSTRAINT "GameSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchParticipant" (
    "id" TEXT NOT NULL,
    "matchId" VARCHAR(64) NOT NULL,
    "seat" INTEGER NOT NULL,
    "playerKey" VARCHAR(64) NOT NULL,
    "profileId" TEXT,
    "displayName" VARCHAR(40) NOT NULL,
    "avatar" VARCHAR(24) NOT NULL,
    "isBot" BOOLEAN NOT NULL DEFAULT false,
    "finalScore" INTEGER NOT NULL DEFAULT 0,
    "finalRank" INTEGER,
    "isWinner" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MatchParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GameRound" (
    "id" TEXT NOT NULL,
    "matchId" VARCHAR(64) NOT NULL,
    "number" INTEGER NOT NULL,
    "outcome" "GuessOutcome" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GameRound_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoundRoleAssignment" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "role" "Role" NOT NULL,

    CONSTRAINT "RoundRoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoundGuess" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "policeParticipantId" TEXT NOT NULL,
    "targetParticipantId" TEXT,
    "correct" BOOLEAN NOT NULL,
    "timedOut" BOOLEAN NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RoundGuess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RoundScore" (
    "id" TEXT NOT NULL,
    "roundId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "totalAfter" INTEGER NOT NULL,

    CONSTRAINT "RoundScore_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GuestIdentity_lastSeenAt_idx" ON "GuestIdentity"("lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "PlayerProfile_guestId_key" ON "PlayerProfile"("guestId");

-- CreateIndex
CREATE INDEX "PlayerStatistics_totalPoints_idx" ON "PlayerStatistics"("totalPoints" DESC);

-- CreateIndex
CREATE INDEX "PlayerStatistics_gamesWon_idx" ON "PlayerStatistics"("gamesWon" DESC);

-- CreateIndex
CREATE INDEX "GameRoom_code_idx" ON "GameRoom"("code");

-- CreateIndex
CREATE INDEX "GameMatch_status_completedAt_idx" ON "GameMatch"("status", "completedAt");

-- CreateIndex
CREATE INDEX "GameMatch_roomId_idx" ON "GameMatch"("roomId");

-- CreateIndex
CREATE UNIQUE INDEX "GameSettings_matchId_key" ON "GameSettings"("matchId");

-- CreateIndex
CREATE INDEX "MatchParticipant_profileId_idx" ON "MatchParticipant"("profileId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchParticipant_matchId_seat_key" ON "MatchParticipant"("matchId", "seat");

-- CreateIndex
CREATE UNIQUE INDEX "MatchParticipant_matchId_playerKey_key" ON "MatchParticipant"("matchId", "playerKey");

-- CreateIndex
CREATE UNIQUE INDEX "GameRound_matchId_number_key" ON "GameRound"("matchId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "RoundRoleAssignment_roundId_participantId_key" ON "RoundRoleAssignment"("roundId", "participantId");

-- CreateIndex
CREATE UNIQUE INDEX "RoundRoleAssignment_roundId_role_key" ON "RoundRoleAssignment"("roundId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "RoundGuess_roundId_key" ON "RoundGuess"("roundId");

-- CreateIndex
CREATE UNIQUE INDEX "RoundScore_roundId_participantId_key" ON "RoundScore"("roundId", "participantId");

-- AddForeignKey
ALTER TABLE "PlayerProfile" ADD CONSTRAINT "PlayerProfile_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "GuestIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlayerStatistics" ADD CONSTRAINT "PlayerStatistics_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "PlayerProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameMatch" ADD CONSTRAINT "GameMatch_roomId_fkey" FOREIGN KEY ("roomId") REFERENCES "GameRoom"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameSettings" ADD CONSTRAINT "GameSettings_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "GameMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchParticipant" ADD CONSTRAINT "MatchParticipant_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "GameMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchParticipant" ADD CONSTRAINT "MatchParticipant_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "PlayerProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameRound" ADD CONSTRAINT "GameRound_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "GameMatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundRoleAssignment" ADD CONSTRAINT "RoundRoleAssignment_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "GameRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundRoleAssignment" ADD CONSTRAINT "RoundRoleAssignment_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "MatchParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundGuess" ADD CONSTRAINT "RoundGuess_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "GameRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundGuess" ADD CONSTRAINT "RoundGuess_policeParticipantId_fkey" FOREIGN KEY ("policeParticipantId") REFERENCES "MatchParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundGuess" ADD CONSTRAINT "RoundGuess_targetParticipantId_fkey" FOREIGN KEY ("targetParticipantId") REFERENCES "MatchParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundScore" ADD CONSTRAINT "RoundScore_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "GameRound"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RoundScore" ADD CONSTRAINT "RoundScore_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "MatchParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
