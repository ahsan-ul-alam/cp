/**
 * Admin Control Center contracts shared by the web app (REST + UI) and the realtime server
 * (admin Socket.IO namespace + internal API). Pure TypeScript — safe for browser bundles.
 *
 * Nothing in these types can carry a role assignment, a guess before it is resolved, a
 * reconnect token or a credential. Admin snapshots are built field-by-field on the server
 * (see apps/realtime-server/src/room.ts `adminSnapshot`), never by spreading game state.
 */

import type { GamePhase } from "@chor-police/game-engine";
import type { RoomStatus } from "./events";

// ---- Roles & permissions ----------------------------------------------------------------------

export const ADMIN_ROLES = ["SUPER_ADMIN", "ADMIN", "MODERATOR", "ANALYST"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export const ADMIN_ROLE_LABELS: Record<AdminRole, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  MODERATOR: "Moderator",
  ANALYST: "Read-only Analyst",
};

export const PERMISSIONS = [
  /** Overview KPIs, live counters. */
  "dashboard:view",
  /** Historical analytics & leaderboard analytics. */
  "analytics:view",
  /** Live room list and room details (sanitized). */
  "rooms:view",
  /** Close a room that has no connected human player. */
  "rooms:close-abandoned",
  /** Close any room (ends an in-progress match as ABANDONED). */
  "rooms:close",
  /** Player directory and player details (pseudonymous). */
  "players:view",
  /** Suspend / restore a guest identity, revoke its live sessions. */
  "players:moderate",
  /** Permanently disable a guest identity. */
  "players:disable",
  /** Health checks and counters. */
  "system:view",
  /** Error details (messages, context). */
  "system:errors",
  /** Read the admin audit log. */
  "audit:view",
  /** Create admins, change roles/status, revoke admin sessions. */
  "admins:manage",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ANALYST: readonly Permission[] = [
  "dashboard:view",
  "analytics:view",
  "rooms:view",
  "players:view",
  "system:view",
];
const MODERATOR: readonly Permission[] = [
  ...ANALYST,
  "rooms:close-abandoned",
  "players:moderate",
  "system:errors",
];
const ADMIN: readonly Permission[] = [...MODERATOR, "rooms:close", "players:disable", "audit:view"];
const SUPER_ADMIN: readonly Permission[] = [...ADMIN, "admins:manage"];

export const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<Permission>> = {
  SUPER_ADMIN: new Set(SUPER_ADMIN),
  ADMIN: new Set(ADMIN),
  MODERATOR: new Set(MODERATOR),
  ANALYST: new Set(ANALYST),
};

export function isAdminRole(value: unknown): value is AdminRole {
  return typeof value === "string" && (ADMIN_ROLES as readonly string[]).includes(value);
}

export function hasPermission(role: AdminRole | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export function permissionsFor(role: AdminRole): Permission[] {
  return [...ROLE_PERMISSIONS[role]];
}

/** Higher number = more privileged. Used to stop admins managing peers or superiors. */
export const ROLE_RANK: Record<AdminRole, number> = {
  ANALYST: 1,
  MODERATOR: 2,
  ADMIN: 3,
  SUPER_ADMIN: 4,
};

// ---- Live monitoring snapshots ----------------------------------------------------------------

export interface AdminRoomPlayer {
  /** Guest id for humans; synthetic seat id for bots that took over. */
  id: string;
  name: string;
  avatar: string;
  seat: number;
  isHost: boolean;
  isReady: boolean;
  connected: boolean;
  /** Seat is currently played by a bot (takeover after disconnect / leave). */
  isBot: boolean;
  /** Left voluntarily mid-match. */
  left: boolean;
  /** Public running total (same number every player in the room can see). */
  score: number | null;
}

export type AdminRoomHealth = "active" | "idle" | "abandoned";

/** Sanitized room snapshot. Contains no roles, no unrevealed guesses, no tokens. */
export interface AdminRoomSnapshot {
  id: string;
  code: string;
  instanceId: string;
  status: RoomStatus;
  phase: GamePhase;
  /** Always "online" today — browser-only modes never create server rooms. */
  mode: "online";
  isPublic: boolean;
  hostId: string;
  hostName: string;
  players: AdminRoomPlayer[];
  humanCount: number;
  connectedHumans: number;
  botSeats: number;
  round: number;
  totalRounds: number;
  matchId: string | null;
  createdAt: number;
  matchStartedAt: number | null;
  lastActivityAt: number;
  /** Rounds already resolved in the current match (public results only). */
  resolvedRounds: number;
  /** Outcome of the latest resolved round, if any. Who held which slip is NOT included. */
  lastOutcome: "correct" | "incorrect" | null;
  health: AdminRoomHealth;
}

export interface AdminRoomActivity {
  at: number;
  kind:
    | "room-created"
    | "player-joined"
    | "player-left"
    | "player-connected"
    | "player-disconnected"
    | "bot-takeover"
    | "host-changed"
    | "settings-changed"
    | "match-started"
    | "phase-changed"
    | "round-resolved"
    | "match-completed"
    | "rematch"
    | "room-closed";
  /** Human-readable, already sanitized. */
  text: string;
}

export interface AdminRoomDetail extends AdminRoomSnapshot {
  settings: {
    totalRounds: number;
    guessTimerSec: number;
    animationSpeed: string;
    skipCinematics: boolean;
    roleLanguage: string;
    isPublic: boolean;
  };
  activity: AdminRoomActivity[];
}

export interface AdminMetricsSnapshot {
  connectionsTotal: number;
  disconnectsTotal: number;
  reconnectsTotal: number;
  /** Reconnects in the last hour. */
  reconnectsLastHour: number;
  handlerCalls: number;
  handlerErrors: number;
  /** Acks that returned INTERNAL. */
  internalFailures: number;
  rateLimited: number;
  dbWriteFailures: number;
  latencyAvgMs: number | null;
  latencyP95Ms: number | null;
  errorsLastHour: number;
}

export interface AdminInstanceOverview {
  instanceId: string;
  startedAt: number;
  uptimeSec: number;
  now: number;
  /** Live game sockets on this instance (several per player with multiple tabs). */
  sockets: number;
  /** Unique guest identities with at least one live socket on this instance. */
  onlinePlayers: number;
  /** Unique human guests seated in an in-game room on this instance. */
  playersInMatches: number;
  activeRooms: number;
  roomsByStatus: Record<RoomStatus, number>;
  adminSockets: number;
  db: { configured: boolean; ok: boolean | null; latencyMs: number | null };
  redis: { configured: boolean; ok: boolean | null; latencyMs: number | null };
  worker: { lastRunAt: number | null; lastStatus: "ok" | "error" | null; lastError: string | null };
  metrics: AdminMetricsSnapshot;
}

/** Internal-API overview also carries the guest ids so the web app can de-duplicate players
 * across instances. Never forwarded to browsers. */
export interface InternalInstanceOverview extends AdminInstanceOverview {
  onlineGuestIds: string[];
  playersInMatchIds: string[];
}

export interface AdminErrorEntry {
  at: number;
  source: string;
  code: string;
  message: string;
  instanceId?: string;
}

// ---- Admin socket namespace (/admin) ----------------------------------------------------------

export const ADMIN_NAMESPACE = "/admin";

export const ADMIN_TOPICS = ["overview", "rooms", "players", "errors"] as const;
export type AdminTopic = (typeof ADMIN_TOPICS)[number] | `room:${string}`;

export const TOPIC_PERMISSIONS: Record<(typeof ADMIN_TOPICS)[number] | "room", Permission> = {
  overview: "dashboard:view",
  rooms: "rooms:view",
  room: "rooms:view",
  players: "players:view",
  errors: "system:errors",
};

export function topicPermission(topic: string): Permission | null {
  if (topic.startsWith("room:")) return /^room:[A-Z0-9]{6}$/.test(topic) ? "rooms:view" : null;
  return (TOPIC_PERMISSIONS as Record<string, Permission | undefined>)[topic] ?? null;
}

export type AdminAck<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: { code: "FORBIDDEN" | "INVALID" | "UNAVAILABLE"; message: string } };

export interface AdminClientToServerEvents {
  "admin:subscribe": (
    payload: { topics: string[] },
    ack: (r: AdminAck<{ granted: string[] }>) => void,
  ) => void;
  "admin:unsubscribe": (payload: { topics: string[] }, ack: (r: AdminAck) => void) => void;
}

export interface AdminServerToClientEvents {
  "admin:hello": (data: { instanceId: string; role: AdminRole }) => void;
  "admin:overview-updated": (data: AdminInstanceOverview) => void;
  "admin:room-created": (room: AdminRoomSnapshot) => void;
  "admin:room-updated": (room: AdminRoomSnapshot) => void;
  "admin:room-closed": (data: {
    id: string;
    code: string;
    instanceId: string;
    reason: string;
    at: number;
  }) => void;
  "admin:room-activity": (data: { code: string; entry: AdminRoomActivity }) => void;
  "admin:player-online": (data: { guestId: string; instanceId: string; at: number }) => void;
  "admin:player-offline": (data: { guestId: string; instanceId: string; at: number }) => void;
  "admin:match-completed": (data: {
    matchId: string;
    roomCode: string;
    instanceId: string;
    rounds: number;
    durationMs: number;
    at: number;
  }) => void;
  "admin:error": (entry: AdminErrorEntry) => void;
  /** Session revoked / expired / role changed: client should re-authenticate. */
  "admin:session-ended": (data: { reason: string }) => void;
}

/** Signed, short-lived ticket the web app hands to the browser for the admin socket. */
export interface AdminSocketTicketPayload {
  /** AdminSession.id */
  sid: string;
  /** AdminAccount.id */
  aid: string;
  role: AdminRole;
  /** Expiry, epoch ms. */
  exp: number;
  /** Single-use nonce. */
  n: string;
}

// ---- Guest moderation -------------------------------------------------------------------------

export const GUEST_STATUSES = ["ACTIVE", "SUSPENDED", "DISABLED"] as const;
export type GuestStatus = (typeof GUEST_STATUSES)[number];

/** Delivered to a socket that is disconnected by moderation. */
export const MODERATION_DISCONNECT_REASON = "moderation";
