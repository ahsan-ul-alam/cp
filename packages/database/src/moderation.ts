import type { Db } from "./client";
import type { GuestStatus, ModerationActionType } from "../generated/prisma/client";
import { randomToken, sha256Hex } from "./security";

export class ModerationError extends Error {}

export interface SetGuestStatusInput {
  guestId: string;
  status: GuestStatus;
  reason: string;
  adminId: string | null;
  /** Only for SUSPENDED. */
  until?: Date | null;
}

const ACTION_FOR: Record<GuestStatus, ModerationActionType> = {
  ACTIVE: "RESTORE",
  SUSPENDED: "SUSPEND",
  DISABLED: "DISABLE",
};

/** Changes a guest identity's moderation state and records the decision. */
export async function setGuestStatus(db: Db, input: SetGuestStatusInput) {
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) throw new ModerationError("A reason is required");
  const guest = await db.guestIdentity.findUnique({ where: { id: input.guestId }, select: { id: true, status: true } });
  if (!guest) throw new ModerationError("Guest identity not found");
  const until = input.status === "SUSPENDED" ? (input.until ?? null) : null;
  if (until && until.getTime() <= Date.now()) throw new ModerationError("Suspension end must be in the future");
  const now = new Date();
  const [updated] = await db.$transaction([
    db.guestIdentity.update({
      where: { id: input.guestId },
      data: {
        status: input.status,
        statusReason: input.status === "ACTIVE" ? null : reason,
        statusChangedAt: now,
        suspendedUntil: until,
      },
      select: { id: true, status: true, suspendedUntil: true },
    }),
    db.moderationAction.create({
      data: {
        guestId: input.guestId,
        action: ACTION_FOR[input.status],
        reason,
        adminId: input.adminId,
        expiresAt: until,
      },
    }),
  ]);
  return { previous: guest.status, current: updated };
}

/**
 * Invalidates the guest's reconnect token (the browser receives a fresh identity on its next
 * visit) and records the action. Live sockets are disconnected by the realtime server.
 */
export async function revokeGuestToken(db: Db, input: { guestId: string; reason: string; adminId: string | null }) {
  const reason = input.reason.trim().slice(0, 500);
  if (!reason) throw new ModerationError("A reason is required");
  const guest = await db.guestIdentity.findUnique({ where: { id: input.guestId }, select: { id: true } });
  if (!guest) throw new ModerationError("Guest identity not found");
  await db.$transaction([
    db.guestIdentity.update({
      where: { id: input.guestId },
      // A hash of a random value nobody holds: no token can match it any more.
      data: { tokenHash: sha256Hex(randomToken(32)) },
    }),
    db.moderationAction.create({
      data: { guestId: input.guestId, action: "REVOKE_SESSIONS", reason, adminId: input.adminId },
    }),
  ]);
}

export async function listModerationForGuest(db: Db, guestId: string, limit = 50) {
  const rows = await db.moderationAction.findMany({
    where: { guestId },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { admin: { select: { email: true, displayName: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    reason: r.reason,
    at: r.createdAt.toISOString(),
    expiresAt: r.expiresAt?.toISOString() ?? null,
    admin: r.admin ? { email: r.admin.email, displayName: r.admin.displayName } : null,
  }));
}
