-- Admin Control Center & analytics.
-- Additive only: new enums, tables and indexes, plus nullable/defaulted columns on existing
-- tables. No existing data is modified or removed.

-- CreateEnum
CREATE TYPE "GuestStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DISABLED');

-- CreateEnum
CREATE TYPE "OfflineMode" AS ENUM ('BOTS', 'LOCAL');

-- CreateEnum
CREATE TYPE "AdminRole" AS ENUM ('SUPER_ADMIN', 'ADMIN', 'MODERATOR', 'ANALYST');

-- CreateEnum
CREATE TYPE "AdminStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "ModerationActionType" AS ENUM ('SUSPEND', 'RESTORE', 'DISABLE', 'REVOKE_SESSIONS');

-- AlterTable
ALTER TABLE "GameMatch" ADD COLUMN     "endReason" VARCHAR(32);

-- AlterTable
ALTER TABLE "GameRoom" ADD COLUMN     "closeReason" VARCHAR(32);

-- AlterTable
ALTER TABLE "GuestIdentity" ADD COLUMN     "status" "GuestStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN     "statusChangedAt" TIMESTAMP(3),
ADD COLUMN     "statusReason" VARCHAR(500),
ADD COLUMN     "suspendedUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "PlayerSession" (
    "id" VARCHAR(64) NOT NULL,
    "guestId" VARCHAR(64) NOT NULL,
    "instanceId" VARCHAR(64) NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "connections" INTEGER NOT NULL DEFAULT 1,
    "reconnects" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PlayerSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PresenceSample" (
    "id" BIGSERIAL NOT NULL,
    "instanceId" VARCHAR(64) NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "onlinePlayers" INTEGER NOT NULL,
    "sockets" INTEGER NOT NULL,
    "activeRooms" INTEGER NOT NULL,
    "playersInMatches" INTEGER NOT NULL,

    CONSTRAINT "PresenceSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AnalyticsEvent" (
    "id" VARCHAR(64) NOT NULL,
    "type" VARCHAR(32) NOT NULL,
    "mode" "OfflineMode" NOT NULL,
    "matchKey" VARCHAR(64) NOT NULL,
    "browserId" VARCHAR(64) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" JSONB NOT NULL,

    CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfflineMatch" (
    "id" VARCHAR(64) NOT NULL,
    "mode" "OfflineMode" NOT NULL,
    "browserId" VARCHAR(64) NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "totalRounds" INTEGER NOT NULL,
    "roundsPlayed" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "humanPlayers" INTEGER NOT NULL,
    "botPlayers" INTEGER NOT NULL,
    "botDifficulty" VARCHAR(12),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OfflineMatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemErrorLog" (
    "id" TEXT NOT NULL,
    "source" VARCHAR(32) NOT NULL,
    "instanceId" VARCHAR(64),
    "code" VARCHAR(64) NOT NULL,
    "message" VARCHAR(1000) NOT NULL,
    "context" JSONB,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SystemErrorLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAccount" (
    "id" TEXT NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "displayName" VARCHAR(80) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" "AdminRole" NOT NULL,
    "status" "AdminStatus" NOT NULL DEFAULT 'ACTIVE',
    "mfaSecret" VARCHAR(255),
    "mfaEnabled" BOOLEAN NOT NULL DEFAULT false,
    "mfaLastStep" INTEGER,
    "failedLoginCount" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastLoginAt" TIMESTAMP(3),
    "passwordChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" VARCHAR(32),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdminAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminSession" (
    "id" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "adminId" TEXT NOT NULL,
    "mfaVerified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" VARCHAR(200),
    "ip" VARCHAR(64),

    CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminAuditLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "adminId" TEXT,
    "actorEmail" VARCHAR(254) NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "targetType" VARCHAR(32),
    "targetId" VARCHAR(128),
    "outcome" VARCHAR(16) NOT NULL,
    "ip" VARCHAR(64),
    "details" JSONB,

    CONSTRAINT "AdminAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModerationAction" (
    "id" TEXT NOT NULL,
    "guestId" VARCHAR(64) NOT NULL,
    "action" "ModerationActionType" NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "adminId" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModerationAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PlayerSession_startedAt_idx" ON "PlayerSession"("startedAt");

-- CreateIndex
CREATE INDEX "PlayerSession_guestId_startedAt_idx" ON "PlayerSession"("guestId", "startedAt");

-- CreateIndex
CREATE INDEX "PlayerSession_endedAt_lastSeenAt_idx" ON "PlayerSession"("endedAt", "lastSeenAt");

-- CreateIndex
CREATE INDEX "PresenceSample_at_idx" ON "PresenceSample"("at");

-- CreateIndex
CREATE UNIQUE INDEX "PresenceSample_instanceId_at_key" ON "PresenceSample"("instanceId", "at");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_occurredAt_idx" ON "AnalyticsEvent"("occurredAt");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_receivedAt_idx" ON "AnalyticsEvent"("receivedAt");

-- CreateIndex
CREATE INDEX "AnalyticsEvent_matchKey_idx" ON "AnalyticsEvent"("matchKey");

-- CreateIndex
CREATE INDEX "OfflineMatch_startedAt_idx" ON "OfflineMatch"("startedAt");

-- CreateIndex
CREATE INDEX "OfflineMatch_mode_startedAt_idx" ON "OfflineMatch"("mode", "startedAt");

-- CreateIndex
CREATE INDEX "OfflineMatch_browserId_idx" ON "OfflineMatch"("browserId");

-- CreateIndex
CREATE INDEX "SystemErrorLog_lastSeenAt_idx" ON "SystemErrorLog"("lastSeenAt");

-- CreateIndex
CREATE INDEX "SystemErrorLog_source_code_lastSeenAt_idx" ON "SystemErrorLog"("source", "code", "lastSeenAt");

-- CreateIndex
CREATE UNIQUE INDEX "AdminAccount_email_key" ON "AdminAccount"("email");

-- CreateIndex
CREATE UNIQUE INDEX "AdminSession_tokenHash_key" ON "AdminSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AdminSession_adminId_idx" ON "AdminSession"("adminId");

-- CreateIndex
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

-- CreateIndex
CREATE INDEX "AdminAuditLog_at_idx" ON "AdminAuditLog"("at");

-- CreateIndex
CREATE INDEX "AdminAuditLog_adminId_at_idx" ON "AdminAuditLog"("adminId", "at");

-- CreateIndex
CREATE INDEX "AdminAuditLog_action_at_idx" ON "AdminAuditLog"("action", "at");

-- CreateIndex
CREATE INDEX "AdminAuditLog_targetType_targetId_idx" ON "AdminAuditLog"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "ModerationAction_guestId_createdAt_idx" ON "ModerationAction"("guestId", "createdAt");

-- CreateIndex
CREATE INDEX "ModerationAction_createdAt_idx" ON "ModerationAction"("createdAt");

-- CreateIndex
CREATE INDEX "GameMatch_startedAt_idx" ON "GameMatch"("startedAt");

-- CreateIndex
CREATE INDEX "GameRoom_createdAt_idx" ON "GameRoom"("createdAt");

-- CreateIndex
CREATE INDEX "GuestIdentity_createdAt_idx" ON "GuestIdentity"("createdAt");

-- CreateIndex
CREATE INDEX "GuestIdentity_status_idx" ON "GuestIdentity"("status");

-- AddForeignKey
ALTER TABLE "PlayerSession" ADD CONSTRAINT "PlayerSession_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "GuestIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminSession" ADD CONSTRAINT "AdminSession_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdminAuditLog" ADD CONSTRAINT "AdminAuditLog_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModerationAction" ADD CONSTRAINT "ModerationAction_guestId_fkey" FOREIGN KEY ("guestId") REFERENCES "GuestIdentity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModerationAction" ADD CONSTRAINT "ModerationAction_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "AdminAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The audit log is append-only. Rows cannot be deleted, and the only permitted update is the
-- foreign key being nulled when an admin account row is removed (ON DELETE SET NULL).
CREATE FUNCTION "admin_audit_log_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'AdminAuditLog is append-only';
  END IF;
  IF NEW."adminId" IS NULL
     AND (to_jsonb(NEW) - 'adminId') = (to_jsonb(OLD) - 'adminId') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'AdminAuditLog is append-only';
END;
$$;

CREATE TRIGGER "AdminAuditLog_append_only"
  BEFORE UPDATE OR DELETE ON "AdminAuditLog"
  FOR EACH ROW EXECUTE FUNCTION "admin_audit_log_append_only"();
