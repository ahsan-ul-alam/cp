import { createServer, type IncomingMessage, type Server as HttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { Redis } from "ioredis";
import type { ServerConfig } from "./config";
import { registerHandlers } from "./handlers";
import { IdentityStore } from "./identity";
import { createLogger, type Logger } from "./logger";
import { MemoryPersistence, PrismaPersistence, type Persistence } from "./persistence";
import { ConnectionCounter, TokenBucketLimiter } from "./rate-limit";
import { MemoryRegistry, RedisRegistry, type RoomRegistry } from "./registry";
import { RoomManager } from "./room-manager";
import type { IO } from "./types";

export interface RealtimeServer {
  io: IO;
  http: HttpServer;
  manager: RoomManager;
  persistence: Persistence;
  log: Logger;
  listen(): Promise<number>;
  close(): Promise<void>;
}

export interface ServerOverrides {
  persistence?: Persistence;
  registry?: RoomRegistry;
  log?: Logger;
}

/**
 * Client IP for rate limiting. Behind a trusted proxy we use X-Real-IP, which nginx
 * overwrites with the peer address (clients cannot spoof it); failing that, the right-most
 * X-Forwarded-For entry (the one appended by our proxy). Without TRUST_PROXY headers are ignored.
 */
export function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const real = req.headers["x-real-ip"];
    const realIp = (Array.isArray(real) ? real[0] : real)?.trim();
    if (realIp) return realIp;
    const fwd = req.headers["x-forwarded-for"];
    const parts = (Array.isArray(fwd) ? fwd.join(",") : fwd)
      ?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts?.[parts.length - 1];
    if (last) return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}

export function createRealtimeServer(
  config: ServerConfig,
  overrides: ServerOverrides = {},
): RealtimeServer {
  const log = overrides.log ?? createLogger(config.logLevel, { instance: config.instanceId });
  const persistence: Persistence =
    overrides.persistence ??
    (config.databaseUrl
      ? PrismaPersistence.fromUrl(config.databaseUrl, log, config.dbPoolMax)
      : new MemoryPersistence());

  const redisClients: Redis[] = [];
  const watchRedis = (client: Redis, name: string) => {
    // Without a listener ioredis errors would only be printed; log them and keep retrying.
    client.on("error", (err) => log.warn("redis error", { client: name, err: String(err) }));
    redisClients.push(client);
    return client;
  };
  let registry: RoomRegistry;
  if (overrides.registry) registry = overrides.registry;
  else if (config.redisUrl) {
    registry = new RedisRegistry(
      watchRedis(new Redis(config.redisUrl, { maxRetriesPerRequest: 3 }), "registry"),
    );
  } else registry = new MemoryRegistry();

  const startedAt = Date.now();
  const allowed = new Set(config.corsOrigins);
  // eslint-disable-next-line prefer-const
  let manager: RoomManager;
  const http = createServer((req, res) => {
    const path = req.url?.split("?")[0];
    if (path === "/healthz" || path === "/health") {
      // Liveness + basic metrics (no secrets, no player data).
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(
        JSON.stringify({
          ok: true,
          instance: config.instanceId,
          uptimeSec: Math.round((Date.now() - startedAt) / 1000),
          rooms: manager.size,
          activeMatches: manager.activeMatches,
          sockets: io.engine.clientsCount,
          rssMb: Math.round(process.memoryUsage().rss / 1e6),
          db: persistence.enabled,
          redis: !!config.redisUrl,
        }),
      );
      return;
    }
    if (path === "/readyz") {
      // Readiness: dependencies reachable.
      void (async () => {
        const checks: Record<string, boolean> = {};
        checks.db = persistence.enabled ? await persistence.ping() : true;
        checks.redis = config.redisUrl ? await registry.ping() : true;
        const ok = Object.values(checks).every(Boolean);
        res.writeHead(ok ? 200 : 503, {
          "content-type": "application/json",
          "cache-control": "no-store",
        });
        res.end(JSON.stringify({ ok, ...checks }));
      })();
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Not found");
  });

  const io: IO = new Server(http, {
    cors: { origin: [...allowed], methods: ["GET", "POST"], credentials: false },
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 20_000,
    pingTimeout: 20_000,
    allowRequest: (req, cb) => {
      // Browsers always send Origin; reject cross-site pages. Non-browser clients send none —
      // they can forge headers anyway, so the real guards are auth, validation and rate limits.
      const origin = req.headers.origin;
      if (origin && !allowed.has(origin)) return cb("origin not allowed", false);
      cb(null, true);
    },
  });

  if (config.redisUrl && !overrides.registry) {
    const pub = watchRedis(new Redis(config.redisUrl), "pub");
    const sub = watchRedis(pub.duplicate(), "sub");
    io.adapter(createAdapter(pub, sub, { key: "cp-socket.io" }));
  }

  manager = new RoomManager({ io, config, persistence, registry, log });
  const identities = new IdentityStore(persistence);
  const limiter = new TokenBucketLimiter(25, 12);
  const connections = new ConnectionCounter(config.maxConnectionsPerIp);
  // New guest identities are DB rows: cap their creation per IP (burst 20, then 1 per 5 s).
  const identityIssuance = new TokenBucketLimiter(20, 0.2);

  io.use(async (socket, next) => {
    const ip = clientIp(socket.request, config.trustProxy);
    if (!connections.acquire(ip)) return next(new Error("too many connections"));
    let released = false;
    const release = () => {
      if (!released) connections.release(ip);
      released = true;
    };
    socket.once("disconnect", release);
    try {
      const identity = await identities.authenticate(socket.handshake.auth, () =>
        identityIssuance.take(ip),
      );
      if (!identity) {
        release();
        return next(new Error("rate limited"));
      }
      socket.data.guestId = identity.guestId;
      socket.data.roomCode = null;
      socket.data.ip = ip;
      socket.data.issuedToken = identity.issuedToken ?? undefined;
      next();
    } catch (err) {
      release();
      log.error("auth failed", { err: String(err) });
      next(new Error("auth failed"));
    }
  });

  io.on("connection", (socket) => {
    const issued = socket.data.issuedToken;
    socket.data.issuedToken = undefined;
    if (issued) socket.emit("session:established", { guestId: socket.data.guestId, token: issued });
    registerHandlers(socket, { manager, limiter, log });
  });

  return {
    io,
    http,
    manager,
    persistence,
    log,
    listen: () =>
      new Promise<number>((resolve, reject) => {
        http.once("error", reject);
        http.listen(config.port, config.host, () => {
          const port = (http.address() as AddressInfo).port;
          manager.startMaintenance();
          persistence.startMaintenance();
          log.info("realtime server listening", {
            port,
            origins: [...allowed],
            trustProxy: config.trustProxy,
          });
          resolve(port);
        });
      }),
    close: async () => {
      manager.stopMaintenance();
      persistence.stopMaintenance();
      manager.closeAll();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await persistence.close();
      await registry.close();
      await Promise.allSettled(redisClients.map((c) => c.quit()));
    },
  };
}
