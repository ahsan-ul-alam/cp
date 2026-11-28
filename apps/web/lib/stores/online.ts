"use client";

import { create } from "zustand";
import type { PlayerMatchStats, PublicRoundResult } from "@chor-police/game-engine";
import type {
  Ack,
  ClientToServerEvents,
  ErrorCode,
  JoinedRoomData,
  PrivateRoleMessage,
  PublicRoomListing,
  RoomSettings,
  RoomView,
} from "@chor-police/shared";
import { getSocket } from "../net/socket";
import { newActionId } from "../utils";

export type ConnStatus = "idle" | "connecting" | "connected" | "reconnecting" | "offline";

/** Transient notification used to drive sounds/toasts. */
export type OnlineSignal =
  | { kind: "joined"; name: string }
  | { kind: "left"; playerId: string }
  | { kind: "phase"; phase: string }
  | { kind: "result"; result: PublicRoundResult }
  | { kind: "completed" };

interface OnlineState {
  status: ConnStatus;
  room: RoomView | null;
  playerId: string | null;
  privateRole: PrivateRoleMessage | null;
  stats: PlayerMatchStats[] | null;
  clockOffset: number;
  fatal: "replaced" | "kicked" | "closed" | null;
  signal: { seq: number; value: OnlineSignal } | null;
  connect: () => void;
  createRoom: (
    profile: { name: string; avatar: string },
    settings?: Partial<RoomSettings>,
  ) => Promise<Ack<JoinedRoomData>>;
  enterRoom: (
    code: string,
    profile: { name: string; avatar: string },
  ) => Promise<Ack<JoinedRoomData>>;
  leave: () => Promise<void>;
  setReady: (ready: boolean) => Promise<Ack>;
  updateSettings: (settings: Partial<RoomSettings>) => Promise<Ack>;
  kick: (playerId: string) => Promise<Ack>;
  start: () => Promise<Ack>;
  reveal: () => Promise<Ack>;
  guess: (targetId: string) => Promise<Ack>;
  next: () => Promise<Ack>;
  rematch: () => Promise<Ack>;
  listPublic: () => Promise<PublicRoomListing[]>;
  reset: () => void;
}

const ACK_TIMEOUT = 8000;

function emit<T = undefined>(event: keyof ClientToServerEvents, payload: unknown): Promise<Ack<T>> {
  const socket = getSocket();
  return new Promise((resolve) => {
    if (!socket.connected) {
      resolve({ ok: false, error: { code: "INTERNAL" as ErrorCode, message: "offline" } });
      return;
    }
    const timer = setTimeout(
      () => resolve({ ok: false, error: { code: "INTERNAL", message: "timeout" } }),
      ACK_TIMEOUT,
    );
    (socket.emit as (e: string, p: unknown, cb: (r: Ack<T>) => void) => void)(
      event,
      payload,
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
    );
  });
}

let listenersBound = false;
let signalSeq = 0;

export const useOnline = create<OnlineState>()((set, get) => {
  const signal = (value: OnlineSignal) => set({ signal: { seq: ++signalSeq, value } });
  const applyJoined = (res: Ack<JoinedRoomData>) => {
    if (res.ok) {
      set({
        room: res.data.room,
        playerId: res.data.playerId,
        privateRole: res.data.privateRole,
        clockOffset: res.data.room.serverNow - Date.now(),
        fatal: null,
      });
    }
    return res;
  };

  function bind() {
    if (listenersBound) return;
    listenersBound = true;
    const s = getSocket();
    s.on("connect", () => {
      const wasReconnecting = get().status === "reconnecting";
      set({ status: "connected" });
      const code = get().room?.code;
      // Transparent seat restoration after a network drop. If the room is gone (e.g. the
      // server restarted), say so instead of leaving the player at a frozen table.
      if (wasReconnecting && code)
        void emit<JoinedRoomData>("player:reconnect", { code }).then((res) => {
          if (res.ok) applyJoined(res);
          else if (res.error.code === "ROOM_NOT_FOUND" || res.error.code === "NOT_IN_ROOM") {
            set({ fatal: "closed", room: null, privateRole: null });
          }
        });
    });
    s.on("room:closed", () => set({ fatal: "closed", room: null, privateRole: null }));
    s.on("disconnect", (reason) => {
      set({ status: reason === "io client disconnect" ? "idle" : "reconnecting" });
    });
    s.on("connect_error", () => {
      set({ status: get().room ? "reconnecting" : "offline" });
    });
    s.on("room:updated", (room) => {
      if (get().room && get().room!.code !== room.code) return;
      set({ room, clockOffset: room.serverNow - Date.now() });
      if (room.status === "lobby") set({ stats: null });
    });
    s.on("game:private-role", (msg) => set({ privateRole: msg }));
    s.on("player:joined", (p) => signal({ kind: "joined", name: p.name }));
    s.on("player:left", (d) => {
      if (d.playerId === get().playerId && d.reason === "kicked") {
        set({ fatal: "kicked", room: null });
        return;
      }
      signal({ kind: "left", playerId: d.playerId });
    });
    s.on("game:phase-changed", (d) => signal({ kind: "phase", phase: d.phase }));
    s.on("game:round-result", (r) => signal({ kind: "result", result: r }));
    s.on("game:completed", (d) => {
      set({ stats: d.stats });
      signal({ kind: "completed" });
    });
    s.on("session:replaced", () => set({ fatal: "replaced" }));
  }

  const roundAction = (event: "game:role-revealed" | "game:next-round") => {
    const round = get().room?.match?.round ?? 0;
    return emit(event, { round, actionId: newActionId() });
  };

  return {
    status: "idle",
    room: null,
    playerId: null,
    privateRole: null,
    stats: null,
    clockOffset: 0,
    fatal: null,
    signal: null,
    connect: () => {
      bind();
      const s = getSocket();
      if (s.connected || s.active) return;
      set({ status: "connecting" });
      s.connect();
    },
    createRoom: async (profile, settings) =>
      applyJoined(await emit<JoinedRoomData>("room:create", { profile, settings })),
    enterRoom: async (code, profile) => {
      // Try to reclaim an existing seat first (reload / reconnect), then join fresh.
      const back = await emit<JoinedRoomData>("player:reconnect", { code });
      if (back.ok) return applyJoined(back);
      return applyJoined(await emit<JoinedRoomData>("room:join", { code, profile }));
    },
    leave: async () => {
      await emit("room:leave", {});
      set({ room: null, privateRole: null, stats: null });
    },
    setReady: (ready) => emit("player:ready", { ready }),
    updateSettings: (settings) => emit("room:update-settings", { settings }),
    kick: (playerId) => emit("room:kick", { playerId }),
    start: () => emit("game:start", { actionId: newActionId() }),
    reveal: () => roundAction("game:role-revealed"),
    guess: (targetId) => {
      const round = get().room?.match?.round ?? 0;
      return emit("game:submit-guess", { round, targetId, actionId: newActionId() });
    },
    next: () => roundAction("game:next-round"),
    rematch: () => emit("game:rematch", { actionId: newActionId() }),
    listPublic: async () => {
      const r = await emit<PublicRoomListing[]>("room:list", {});
      return r.ok ? r.data : [];
    },
    reset: () => set({ room: null, privateRole: null, stats: null, fatal: null }),
  };
});
