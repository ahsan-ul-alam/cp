import { randomInt } from "node:crypto";
import {
  defaultRoomSettings,
  roomSettingsSchema,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type Ack,
  type JoinedRoomData,
  type PlayerProfileInput,
  type PublicRoomListing,
  type RoomSettings,
} from "@chor-police/shared";
import type { ServerConfig } from "./config";
import type { Logger } from "./logger";
import type { Persistence } from "./persistence";
import { REGISTRY_HEARTBEAT_MS, type RoomRegistry } from "./registry";
import { fail, Room } from "./room";
import type { ClientSocket, IO } from "./types";

export function generateRoomCode(): string {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++)
    code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
  return code;
}

export interface RoomManagerDeps {
  io: IO;
  config: ServerConfig;
  persistence: Persistence;
  registry: RoomRegistry;
  log: Logger;
  now?: () => number;
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  /** Each guest can sit in at most one room at a time. */
  private guestRoom = new Map<string, string>();
  private readonly now: () => number;

  constructor(private readonly deps: RoomManagerDeps) {
    this.now = deps.now ?? Date.now;
  }

  private heartbeat: NodeJS.Timeout | null = null;

  get size(): number {
    return this.rooms.size;
  }

  get activeMatches(): number {
    let n = 0;
    for (const r of this.rooms.values()) if (r.status === "in-game") n++;
    return n;
  }

  /** Keep registry reservations and public listings alive while rooms exist. */
  startMaintenance(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => void this.beat(), REGISTRY_HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  stopMaintenance(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  async beat(): Promise<void> {
    const codes = [...this.rooms.keys()];
    try {
      await this.deps.registry.refresh(codes, this.deps.config.instanceId);
      for (const room of this.rooms.values()) {
        const listing = room.listing();
        if (listing) await this.deps.registry.setListing(room.code, listing);
      }
    } catch (err) {
      this.deps.log.warn("registry heartbeat failed", { err: String(err) });
    }
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  roomOf(guestId: string): Room | undefined {
    const code = this.guestRoom.get(guestId);
    return code ? this.rooms.get(code) : undefined;
  }

  async create(
    guestId: string,
    profile: PlayerProfileInput,
    partial: Partial<RoomSettings> | undefined,
    socket: ClientSocket,
  ): Promise<Ack<JoinedRoomData>> {
    const parsed = roomSettingsSchema.safeParse({ ...defaultRoomSettings(), ...partial });
    if (!parsed.success) return fail("INVALID_PAYLOAD", "Invalid settings");
    this.leaveCurrent(guestId, socket);

    let code: string | null = null;
    for (let attempt = 0; attempt < 20 && !code; attempt++) {
      const candidate = generateRoomCode();
      if (this.rooms.has(candidate)) continue;
      if (await this.deps.registry.reserve(candidate, this.deps.config.instanceId))
        code = candidate;
    }
    if (!code) return fail("INTERNAL", "Could not allocate a room code");

    const room = new Room(code, guestId, parsed.data, {
      io: this.deps.io,
      config: this.deps.config,
      persistence: this.deps.persistence,
      log: this.deps.log,
      now: this.now,
      onClosed: (r) => this.onClosed(r),
      onListingChanged: (r) =>
        void this.deps.registry.setListing(r.code, r.listing()).catch(() => {}),
    });
    this.rooms.set(code, room);
    const res = room.join(guestId, profile, socket);
    if (res.ok) {
      this.guestRoom.set(guestId, code);
      socket.emit("room:created", res.data.room);
      this.deps.log.info("room created", { room: code });
    }
    return res;
  }

  async join(
    guestId: string,
    code: string,
    profile: PlayerProfileInput,
    socket: ClientSocket,
  ): Promise<Ack<JoinedRoomData>> {
    const room = this.rooms.get(code);
    if (!room || room.isClosed) return this.missing(code);
    if (this.guestRoom.get(guestId) !== code) this.leaveCurrent(guestId, socket);
    const res = room.join(guestId, profile, socket);
    if (res.ok) this.guestRoom.set(guestId, code);
    return res;
  }

  async reconnect(
    guestId: string,
    code: string,
    socket: ClientSocket,
  ): Promise<Ack<JoinedRoomData>> {
    const room = this.rooms.get(code);
    if (!room || room.isClosed) return this.missing(code);
    if (!room.has(guestId)) return fail("NOT_IN_ROOM");
    const res = room.reconnect(guestId, socket);
    if (res.ok) this.guestRoom.set(guestId, code);
    return res;
  }

  leave(guestId: string, socket: ClientSocket | null): Ack {
    const room = this.roomOf(guestId);
    if (!room) return fail("NOT_IN_ROOM");
    const res = room.leave(guestId, socket);
    if (res.ok) this.guestRoom.delete(guestId);
    return res;
  }

  handleDisconnect(guestId: string, socketId: string): void {
    this.roomOf(guestId)?.handleDisconnect(guestId, socketId);
  }

  async listPublic(): Promise<PublicRoomListing[]> {
    return this.deps.registry.listPublic(30);
  }

  closeAll(): void {
    for (const room of [...this.rooms.values()]) room.close("shutdown");
  }

  private leaveCurrent(guestId: string, socket: ClientSocket): void {
    const current = this.roomOf(guestId);
    if (current) {
      current.leave(guestId, socket);
      this.guestRoom.delete(guestId);
    }
  }

  private async missing(code: string): Promise<Ack<JoinedRoomData>> {
    const owner = await this.deps.registry.owner(code).catch(() => null);
    if (owner && owner !== this.deps.config.instanceId) return fail("ROOM_ON_OTHER_INSTANCE");
    return fail("ROOM_NOT_FOUND");
  }

  private onClosed(room: Room): void {
    this.rooms.delete(room.code);
    for (const [guest, code] of this.guestRoom)
      if (code === room.code) this.guestRoom.delete(guest);
    void this.deps.registry.release(room.code).catch(() => {});
  }
}
