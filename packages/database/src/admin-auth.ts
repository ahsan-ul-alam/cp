/**
 * Admin accounts, sessions and audit log. Used by the web app's route handlers, the provisioning
 * CLI and the realtime server (to re-validate admin socket sessions).
 */
import type { AdminRole } from "@chor-police/shared";
import type { Db } from "./client";
import type { AdminAccount, AdminSession, Prisma } from "../generated/prisma/client";
import { hashPassword, passwordPolicyError, randomToken, sha256Hex } from "./security";

export const ADMIN_SESSION_ABSOLUTE_MS = 12 * 60 * 60 * 1000;
export const ADMIN_SESSION_IDLE_MS = 30 * 60 * 1000;
/** lastSeenAt is written at most this often (keeps hot reads cheap). */
const TOUCH_INTERVAL_MS = 60 * 1000;

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

// ---- Accounts ---------------------------------------------------------------------------------

/** Account fields that are safe to send to the browser. */
export interface AdminAccountDto {
  id: string;
  email: string;
  displayName: string;
  role: AdminRole;
  status: "ACTIVE" | "DISABLED";
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export function toAdminDto(a: AdminAccount): AdminAccountDto {
  return {
    id: a.id,
    email: a.email,
    displayName: a.displayName,
    role: a.role,
    status: a.status,
    mfaEnabled: a.mfaEnabled,
    lastLoginAt: a.lastLoginAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
  };
}

export class AdminInputError extends Error {}

export async function createAdminAccount(
  db: Db,
  input: { email: string; displayName: string; password: string; role: AdminRole; createdById?: string | null },
): Promise<AdminAccount> {
  const email = normalizeEmail(input.email);
  if (!EMAIL_RE.test(email)) throw new AdminInputError("Invalid e-mail address");
  const displayName = input.displayName.trim().slice(0, 80);
  if (!displayName) throw new AdminInputError("Display name is required");
  const policy = passwordPolicyError(input.password);
  if (policy) throw new AdminInputError(policy);
  const existing = await db.adminAccount.findUnique({ where: { email }, select: { id: true } });
  if (existing) throw new AdminInputError("An admin with this e-mail already exists");
  return db.adminAccount.create({
    data: {
      email,
      displayName,
      role: input.role,
      passwordHash: await hashPassword(input.password),
      // App clock, like AdminSession.createdAt — checkSession compares the two.
      passwordChangedAt: new Date(),
      createdById: input.createdById ?? null,
    },
  });
}

export async function setAdminPassword(db: Db, adminId: string, password: string): Promise<void> {
  const policy = passwordPolicyError(password);
  if (policy) throw new AdminInputError(policy);
  await db.$transaction([
    db.adminAccount.update({
      where: { id: adminId },
      data: {
        passwordHash: await hashPassword(password),
        passwordChangedAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    }),
    // Changing a password ends every existing session.
    db.adminSession.updateMany({ where: { adminId, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
}

export async function recordLoginFailure(db: Db, account: AdminAccount, now = new Date()): Promise<void> {
  const failures = account.failedLoginCount + 1;
  await db.adminAccount.update({
    where: { id: account.id },
    data:
      failures >= LOGIN_MAX_FAILURES
        ? { failedLoginCount: 0, lockedUntil: new Date(now.getTime() + LOGIN_LOCK_MS) }
        : { failedLoginCount: failures },
  });
}

export function isLocked(account: Pick<AdminAccount, "lockedUntil">, now = Date.now()): boolean {
  return !!account.lockedUntil && account.lockedUntil.getTime() > now;
}

// ---- Sessions ---------------------------------------------------------------------------------

export interface CreatedSession {
  token: string;
  session: AdminSession;
}

export async function createAdminSession(
  db: Db,
  account: AdminAccount,
  meta: { userAgent?: string | null; ip?: string | null },
  now = new Date(),
): Promise<CreatedSession> {
  const token = randomToken(32);
  const [session] = await db.$transaction([
    db.adminSession.create({
      data: {
        tokenHash: sha256Hex(token),
        adminId: account.id,
        mfaVerified: !account.mfaEnabled,
        createdAt: now,
        expiresAt: new Date(now.getTime() + ADMIN_SESSION_ABSOLUTE_MS),
        lastSeenAt: now,
        userAgent: meta.userAgent?.slice(0, 200) ?? null,
        ip: meta.ip ?? null,
      },
    }),
    db.adminAccount.update({
      where: { id: account.id },
      data: { failedLoginCount: 0, lockedUntil: null, ...(account.mfaEnabled ? {} : { lastLoginAt: now }) },
    }),
  ]);
  return { token, session };
}

export type SessionWithAdmin = AdminSession & { admin: AdminAccount };

export type SessionCheck =
  | { ok: true; session: SessionWithAdmin }
  | { ok: false; reason: "missing" | "revoked" | "expired" | "idle" | "disabled" | "password-changed" };

/** Validates a session (absolute + idle expiry, revocation, account status). */
export function checkSession(s: SessionWithAdmin | null, now = Date.now()): SessionCheck {
  if (!s) return { ok: false, reason: "missing" };
  if (s.revokedAt) return { ok: false, reason: "revoked" };
  if (s.expiresAt.getTime() <= now) return { ok: false, reason: "expired" };
  if (s.lastSeenAt.getTime() + ADMIN_SESSION_IDLE_MS <= now) return { ok: false, reason: "idle" };
  if (s.admin.status !== "ACTIVE") return { ok: false, reason: "disabled" };
  if (s.admin.passwordChangedAt.getTime() > s.createdAt.getTime() + 1000)
    return { ok: false, reason: "password-changed" };
  return { ok: true, session: s };
}

export async function findSessionByToken(db: Db, token: string): Promise<SessionWithAdmin | null> {
  if (!token || token.length > 128) return null;
  return db.adminSession.findUnique({ where: { tokenHash: sha256Hex(token) }, include: { admin: true } });
}

export async function findSessionById(db: Db, id: string): Promise<SessionWithAdmin | null> {
  return db.adminSession.findUnique({ where: { id }, include: { admin: true } });
}

/** Sliding idle expiry; writes at most once a minute. */
export async function touchSession(db: Db, s: AdminSession, now = new Date()): Promise<void> {
  if (now.getTime() - s.lastSeenAt.getTime() < TOUCH_INTERVAL_MS) return;
  await db.adminSession.update({ where: { id: s.id }, data: { lastSeenAt: now } });
}

export async function revokeSession(db: Db, id: string): Promise<void> {
  await db.adminSession.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
}

export async function revokeAdminSessions(db: Db, adminId: string, exceptId?: string): Promise<number> {
  const r = await db.adminSession.updateMany({
    where: { adminId, revokedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
    data: { revokedAt: new Date() },
  });
  return r.count;
}

export async function markSessionMfaVerified(db: Db, sessionId: string, adminId: string, step: number): Promise<void> {
  const now = new Date();
  await db.$transaction([
    db.adminSession.update({ where: { id: sessionId }, data: { mfaVerified: true, lastSeenAt: now } }),
    db.adminAccount.update({ where: { id: adminId }, data: { mfaLastStep: step, lastLoginAt: now } }),
  ]);
}

// ---- Audit log --------------------------------------------------------------------------------

export type AuditOutcome = "success" | "denied" | "failure";

export interface AuditEntryInput {
  adminId: string | null;
  actorEmail: string;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  outcome: AuditOutcome;
  ip?: string | null;
  details?: Record<string, unknown> | null;
}

/** Strip anything that looks like a secret before it reaches the audit log. */
function scrubDetails(details: Record<string, unknown> | null | undefined): Prisma.InputJsonValue | undefined {
  if (!details) return undefined;
  const banned = /pass|secret|token|otp|totp|cookie|hash|mfa/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(details)) {
    if (banned.test(k)) continue;
    out[k] = typeof v === "string" ? v.slice(0, 500) : v;
  }
  return out as Prisma.InputJsonValue;
}

export async function writeAudit(db: Db, e: AuditEntryInput): Promise<void> {
  await db.adminAuditLog.create({
    data: {
      adminId: e.adminId,
      actorEmail: e.actorEmail.slice(0, 254),
      action: e.action.slice(0, 64),
      targetType: e.targetType ?? null,
      targetId: e.targetId?.slice(0, 128) ?? null,
      outcome: e.outcome,
      ip: e.ip ?? null,
      details: scrubDetails(e.details),
    },
  });
}

export interface AuditQuery {
  page: number;
  pageSize: number;
  action?: string | null;
  adminId?: string | null;
  targetId?: string | null;
  outcome?: AuditOutcome | null;
  from?: Date | null;
  to?: Date | null;
}

export async function listAudit(db: Db, q: AuditQuery) {
  const where: Prisma.AdminAuditLogWhereInput = {
    ...(q.action ? { action: { startsWith: q.action } } : {}),
    ...(q.adminId ? { adminId: q.adminId } : {}),
    ...(q.targetId ? { targetId: q.targetId } : {}),
    ...(q.outcome ? { outcome: q.outcome } : {}),
    ...(q.from || q.to ? { at: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lt: q.to } : {}) } } : {}),
  };
  const [total, rows] = await Promise.all([
    db.adminAuditLog.count({ where }),
    db.adminAuditLog.findMany({
      where,
      orderBy: { at: "desc" },
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
    }),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      adminId: r.adminId,
      actorEmail: r.actorEmail,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      outcome: r.outcome,
      ip: r.ip,
      details: r.details,
    })),
  };
}
