import { randomBytes } from "node:crypto";
import { io as ioClient, type Socket } from "socket.io-client";
import type {
  Ack,
  ClientToServerEvents,
  JoinedRoomData,
  PrivateRoleMessage,
  RoomView,
  ServerToClientEvents,
} from "@chor-police/shared";
import type { ServerConfig } from "../src/config";
import { createLogger } from "../src/logger";
import type { Persistence } from "../src/persistence";
import { createRealtimeServer, type RealtimeServer } from "../src/server";

export function testConfig(over: Partial<ServerConfig> = {}): ServerConfig {
  return {
    port: 0,
    host: "127.0.0.1",
    corsOrigins: ["http://localhost:3000"],
    databaseUrl: undefined,
    dbPoolMax: 5,
    redisUrl: undefined,
    instanceId: "test",
    trustProxy: false,
    maxConnectionsPerIp: 40,
    timeScale: 0.05,
    lobbyGraceMs: 300,
    takeoverMs: 300,
    abandonMs: 2000,
    logLevel: "silent",
    ...over,
  };
}

export async function startServer(
  over: Partial<ServerConfig> = {},
  persistence?: Persistence,
): Promise<{ server: RealtimeServer; url: string }> {
  const server = createRealtimeServer(testConfig(over), {
    log: createLogger("silent"),
    ...(persistence ? { persistence } : {}),
  });
  const port = await server.listen();
  return { server, url: `http://127.0.0.1:${port}` };
}

type AnyEvent = { name: string; payload: unknown; at: number };

export class TestClient {
  readonly socket: Socket<ServerToClientEvents, ClientToServerEvents>;
  readonly events: AnyEvent[] = [];
  identity: { guestId: string; token: string } | null = null;
  playerId: string | null = null;
  room: RoomView | null = null;
  roles = new Map<number, PrivateRoleMessage>();

  constructor(
    url: string,
    auth?: { guestId: string; token: string },
    extraHeaders?: Record<string, string>,
  ) {
    this.identity = auth ?? null;
    this.socket = ioClient(url, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      auth: auth ?? {},
      ...(extraHeaders ? { extraHeaders } : {}),
    }) as Socket<ServerToClientEvents, ClientToServerEvents>;
    this.socket.onAny((name: string, payload: unknown) => {
      this.events.push({ name, payload, at: Date.now() });
      if (name === "room:updated") this.room = payload as RoomView;
      if (name === "game:private-role") {
        const m = payload as PrivateRoleMessage;
        this.roles.set(m.round, m);
      }
    });
    this.socket.on("session:established", (d) => {
      this.identity = d;
    });
  }

  async connected(): Promise<this> {
    if (this.socket.connected && this.identity) return this;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("connect timeout")), 4000);
      const done = () => {
        if (this.identity) {
          clearTimeout(t);
          resolve();
        }
      };
      this.socket.on("session:established", done);
      this.socket.on("connect", () => setTimeout(done, 50));
      this.socket.on("connect_error", (e) => {
        clearTimeout(t);
        reject(e);
      });
    });
    return this;
  }

  emit<T = undefined>(event: keyof ClientToServerEvents, payload: unknown): Promise<Ack<T>> {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`ack timeout for ${event}`)), 4000);
      (this.socket.emit as (e: string, p: unknown, cb: (r: Ack<T>) => void) => void)(
        event,
        payload,
        (r) => {
          clearTimeout(t);
          resolve(r);
        },
      );
    });
  }

  async create(name = "Host", settings: Record<string, unknown> = {}): Promise<JoinedRoomData> {
    const r = await this.emit<JoinedRoomData>("room:create", {
      profile: { name, avatar: "tiger" },
      settings,
    });
    if (!r.ok) throw new Error(`create failed: ${r.error.code}`);
    this.playerId = r.data.playerId;
    this.room = r.data.room;
    return r.data;
  }

  async join(code: string, name: string): Promise<Ack<JoinedRoomData>> {
    const r = await this.emit<JoinedRoomData>("room:join", {
      code,
      profile: { name, avatar: "fish" },
    });
    if (r.ok) {
      this.playerId = r.data.playerId;
      this.room = r.data.room;
    }
    return r;
  }

  /** Index to pass as `since` so only events after this point are matched. */
  mark(): number {
    return this.events.length;
  }

  waitFor<T = unknown>(
    name: string,
    pred: (p: T) => boolean = () => true,
    timeout = 5000,
    since = 0,
  ): Promise<T> {
    const existing = this.events.slice(since).find((e) => e.name === name && pred(e.payload as T));
    if (existing) return Promise.resolve(existing.payload as T);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.socket.offAny(handler);
        reject(new Error(`timeout waiting for ${name}`));
      }, timeout);
      const handler = (n: string, p: unknown) => {
        if (n === name && pred(p as T)) {
          clearTimeout(t);
          this.socket.offAny(handler);
          resolve(p as T);
        }
      };
      this.socket.onAny(handler);
    });
  }

  close(): void {
    this.socket.disconnect();
  }
}

export function actionId(): string {
  return randomBytes(9).toString("base64url");
}

/** Create a room with four connected players; returns [host, ...others]. */
export async function fullTable(
  url: string,
  settings: Record<string, unknown> = {},
): Promise<TestClient[]> {
  const host = await new TestClient(url).connected();
  const { room } = await host.create("Host", { guessTimerSec: 0, ...settings });
  const others: TestClient[] = [];
  for (const name of ["Bina", "Chandu", "Dipu"]) {
    const c = await new TestClient(url).connected();
    const r = await c.join(room.code, name);
    if (!r.ok) throw new Error(`join failed ${r.error.code}`);
    others.push(c);
  }
  return [host, ...others];
}

export async function readyAll(clients: TestClient[]): Promise<void> {
  for (const c of clients.slice(1)) {
    const r = await c.emit("player:ready", { ready: true });
    if (!r.ok) throw new Error(r.error.code);
  }
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
