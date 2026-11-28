import type { Server, Socket } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@chor-police/shared";

export interface SocketData {
  guestId: string;
  roomCode: string | null;
  ip: string;
  /** New reconnect token issued during the handshake (delivered once, then cleared). */
  issuedToken?: string | undefined;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type IO = Server<ClientToServerEvents, ServerToClientEvents, {}, SocketData>;
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type ClientSocket = Socket<ClientToServerEvents, ServerToClientEvents, {}, SocketData>;
