import type {
  GamePhase,
  PublicMatchView,
  PublicRoundResult,
  RoleId,
  Standing,
  PlayerMatchStats,
} from "@chor-police/game-engine";
import type { z } from "zod";
import type { ErrorCode } from "./constants";
import type {
  actionPayload,
  createRoomPayload,
  guessPayload,
  joinRoomPayload,
  kickPayload,
  readyPayload,
  reconnectPayload,
  roundActionPayload,
  RoomSettings,
  updateSettingsPayload,
} from "./schemas";

// ---- Views ----------------------------------------------------------------------------------

export interface RoomPlayerView {
  id: string;
  name: string;
  avatar: string;
  seat: number;
  isHost: boolean;
  isReady: boolean;
  connected: boolean;
  isBot: boolean;
}

export type RoomCloseReason = "shutdown" | "abandoned" | "empty";

export type RoomStatus ="lobby" | "in-game" | "completed";

/** Public room snapshot — safe to broadcast to everyone in the room. */
export interface RoomView {
  code: string;
  status: RoomStatus;
  phase: GamePhase;
  hostId: string;
  players: RoomPlayerView[];
  settings: RoomSettings;
  match: PublicMatchView | null;
  /** Server clock when the snapshot was produced (for timer skew correction). */
  serverNow: number;
}

export interface PublicRoomListing {
  code: string;
  hostName: string;
  playerCount: number;
  totalRounds: number;
}

export interface PrivateRoleMessage {
  matchId: string;
  round: number;
  role: RoleId;
}

export interface MatchCompletedMessage {
  matchId: string;
  standings: Standing[];
  stats: PlayerMatchStats[];
}

export interface GameErrorMessage {
  code: ErrorCode;
  message: string;
}

export type Ack<T = undefined> = { ok: true; data: T } | { ok: false; error: GameErrorMessage };
export type AckFn<T = undefined> = (response: Ack<T>) => void;

export interface JoinedRoomData {
  room: RoomView;
  playerId: string;
  /** Present when rejoining mid-round. */
  privateRole: PrivateRoleMessage | null;
}

// ---- Event contracts ------------------------------------------------------------------------
//
// Visibility legend used below:
//   [private]   sent only to the one player it concerns (their personal socket room)
//   [room]      broadcast to every socket in the room
//   [host]      action only the current host may perform (validated server-side)
//   [self]      reply to the requesting socket only

type In<S extends z.ZodType> = z.input<S>;

export interface ClientToServerEvents {
  /** [self] Create a private/public room; caller becomes host. */
  "room:create": (payload: In<typeof createRoomPayload>, ack: AckFn<JoinedRoomData>) => void;
  /** [self] Join by six-character code. */
  "room:join": (payload: In<typeof joinRoomPayload>, ack: AckFn<JoinedRoomData>) => void;
  /** [self] Leave the current room. Mid-match seats are taken over by a bot. */
  "room:leave": (payload: Record<string, never>, ack: AckFn) => void;
  /** [self] List open public lobbies. */
  "room:list": (payload: Record<string, never>, ack: AckFn<PublicRoomListing[]>) => void;
  /** [host] Change settings — only in the lobby (locked once a match starts). */
  "room:update-settings": (payload: In<typeof updateSettingsPayload>, ack: AckFn) => void;
  /** [host] Remove a player from the lobby. */
  "room:kick": (payload: In<typeof kickPayload>, ack: AckFn) => void;
  /** Toggle ready status in the lobby. */
  "player:ready": (payload: In<typeof readyPayload>, ack: AckFn) => void;
  /** Restore a seat after a disconnect / page reload (identity from the handshake token). */
  "player:reconnect": (payload: In<typeof reconnectPayload>, ack: AckFn<JoinedRoomData>) => void;
  /** [host] Start the match once four players are ready. */
  "game:start": (payload: In<typeof actionPayload>, ack: AckFn) => void;
  /** Player has peeked at their own slip. */
  "game:role-revealed": (payload: In<typeof roundActionPayload>, ack: AckFn) => void;
  /** Police only — the single, final accusation. */
  "game:submit-guess": (payload: In<typeof guessPayload>, ack: AckFn) => void;
  /** [host] Skip the result countdown. */
  "game:next-round": (payload: In<typeof roundActionPayload>, ack: AckFn) => void;
  /** [host] Back to the lobby with the same players after a completed match. */
  "game:rematch": (payload: In<typeof actionPayload>, ack: AckFn) => void;
}

export interface ServerToClientEvents {
  /** [self] Issued guest identity. Store it to reconnect later. */
  "session:established": (data: { guestId: string; token: string }) => void;
  /** [self] Another tab/device took over this seat. */
  "session:replaced": () => void;
  /** [room] The room no longer exists (server shutdown, abandoned, or emptied). */
  "room:closed": (data: { reason: RoomCloseReason }) => void;
  /** [self] Room created (also returned in the ack). */
  "room:created": (room: RoomView) => void;
  /** [room] Full public snapshot after any change. Never contains unrevealed roles. */
  "room:updated": (room: RoomView) => void;
  /** [room] */
  "player:joined": (player: RoomPlayerView) => void;
  /** [room] */
  "player:left": (data: {
    playerId: string;
    reason: "left" | "kicked" | "timeout";
    replacedByBot: boolean;
  }) => void;
  /** [room] */
  "player:connection-updated": (data: { playerId: string; connected: boolean }) => void;
  /** [room] */
  "game:phase-changed": (data: {
    phase: GamePhase;
    round: number;
    deadline: number | null;
    serverNow: number;
  }) => void;
  /** [private] Your own slip — never sent to anyone else. */
  "game:private-role": (data: PrivateRoleMessage) => void;
  /** [room] Police identity is public once guessing opens. */
  "game:guess-open": (data: {
    round: number;
    policeId: string;
    deadline: number | null;
    serverNow: number;
  }) => void;
  /** [room] Sent only after the server has finalised the guess. */
  "game:round-result": (result: PublicRoundResult) => void;
  /** [room] */
  "game:scoreboard-updated": (data: { totals: Record<string, number> }) => void;
  /** [room] */
  "game:completed": (data: MatchCompletedMessage) => void;
  /** [self] Asynchronous error not tied to an ack. */
  "game:error": (error: GameErrorMessage) => void;
}

export interface SocketAuth {
  guestId?: string;
  token?: string;
}

export type { RoomSettings };
export type ReadyPayload = z.infer<typeof readyPayload>;
export type GuessPayload = z.infer<typeof guessPayload>;
export type ReconnectPayload = z.infer<typeof reconnectPayload>;
export type JoinRoomPayload = z.infer<typeof joinRoomPayload>;
