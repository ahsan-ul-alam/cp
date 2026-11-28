"use client";

import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@chor-police/shared";

export type GameSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const IDENTITY_KEY = "cp.identity";

export interface StoredIdentity {
  guestId: string;
  token: string;
}

export function loadIdentity(): StoredIdentity | null {
  try {
    const raw = localStorage.getItem(IDENTITY_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StoredIdentity>;
    return typeof v.guestId === "string" && typeof v.token === "string"
      ? { guestId: v.guestId, token: v.token }
      : null;
  } catch {
    return null;
  }
}

export function saveIdentity(id: StoredIdentity): void {
  try {
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(id));
  } catch {
    /* private mode: identity lasts for this tab only */
  }
}

export function realtimeUrl(): string {
  const configured = process.env.NEXT_PUBLIC_REALTIME_URL;
  if (configured) return configured;
  // Dev default: same host, port 4000.
  return `${window.location.protocol}//${window.location.hostname}:4000`;
}

let socket: GameSocket | null = null;

/** Lazily created singleton. The handshake re-reads the stored identity on every (re)connect. */
export function getSocket(): GameSocket {
  if (socket) return socket;
  socket = io(realtimeUrl(), {
    autoConnect: false,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
    timeout: 8000,
    auth: (cb) => cb(loadIdentity() ?? {}),
  }) as GameSocket;
  socket.on("session:established", (identity) => saveIdentity(identity));
  return socket;
}
