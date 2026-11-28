import { randomBytes } from "node:crypto";
import { z } from "zod";

const DEFAULT_DEV_ORIGINS = "http://localhost:3000,http://127.0.0.1:3000";

const optionalString = z
  .string()
  .optional()
  .or(z.literal("").transform(() => undefined));

const envSchema = z.object({
  NODE_ENV: z.string().optional(),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  HOST: z.string().default("0.0.0.0"),
  /** Comma-separated list of allowed browser origins. REQUIRED in production. */
  CORS_ORIGINS: optionalString,
  DATABASE_URL: z
    .string()
    .url()
    .optional()
    .or(z.literal("").transform(() => undefined)),
  /** Max PostgreSQL connections held by this process. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  REDIS_URL: optionalString,
  INSTANCE_ID: z.string().min(1).max(64).optional(),
  /** "1" only behind a trusted reverse proxy that sets X-Real-IP (see deploy/nginx). */
  TRUST_PROXY: z.enum(["0", "1", "true", "false"]).default("0"),
  /** Concurrent sockets allowed per client IP. */
  MAX_CONNECTIONS_PER_IP: z.coerce.number().int().min(1).max(10_000).default(40),
  /** Multiplies all game timers. 1 in production; tests use < 1. */
  GAME_TIME_SCALE: z.coerce.number().positive().max(10).default(1),
  /** Lobby seat is freed if its player stays disconnected this long. */
  LOBBY_GRACE_MS: z.coerce.number().int().positive().default(30_000),
  /** Mid-match, a disconnected player's seat is played by a bot after this long. */
  TAKEOVER_MS: z.coerce.number().int().positive().default(45_000),
  /** Rooms with no connected human for this long are closed. */
  ABANDON_MS: z.coerce.number().int().positive().default(120_000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
});

export interface ServerConfig {
  port: number;
  host: string;
  corsOrigins: string[];
  databaseUrl: string | undefined;
  dbPoolMax: number;
  redisUrl: string | undefined;
  instanceId: string;
  trustProxy: boolean;
  maxConnectionsPerIp: number;
  timeScale: number;
  lobbyGraceMs: number;
  takeoverMs: number;
  abandonMs: number;
  logLevel: "debug" | "info" | "warn" | "error" | "silent";
}

export interface LoadedConfig {
  config: ServerConfig;
  /** Non-fatal production concerns, logged at startup. */
  warnings: string[];
}

/**
 * Parse and validate the environment. In production (NODE_ENV=production) unsafe
 * settings are fatal rather than silently defaulted.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): LoadedConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid realtime-server environment:\n${z.prettifyError(parsed.error)}`);
  }
  const e = parsed.data;
  const production = e.NODE_ENV === "production";
  const errors: string[] = [];
  const warnings: string[] = [];

  if (production && !e.CORS_ORIGINS) {
    errors.push(
      "CORS_ORIGINS must be set explicitly in production (e.g. https://chorpolice.example).",
    );
  }
  const corsOrigins = (e.CORS_ORIGINS ?? DEFAULT_DEV_ORIGINS)
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  for (const o of corsOrigins) {
    if (o === "*") errors.push("CORS_ORIGINS must not contain '*'.");
    else if (!/^https?:\/\/[^/\s]+$/.test(o))
      errors.push(`CORS_ORIGINS entry is not an origin: ${o}`);
    else if (
      production &&
      o.startsWith("http://") &&
      !/\/\/(localhost|127\.0\.0\.1)(:|$)/.test(o)
    ) {
      warnings.push(`CORS origin ${o} is not HTTPS.`);
    }
  }
  if (production && e.GAME_TIME_SCALE !== 1)
    warnings.push(`GAME_TIME_SCALE=${e.GAME_TIME_SCALE} in production.`);
  if (production && !e.DATABASE_URL)
    warnings.push("DATABASE_URL not set: statistics and leaderboard are disabled.");
  if (production && !e.INSTANCE_ID && e.REDIS_URL) {
    warnings.push(
      "INSTANCE_ID not set while REDIS_URL is: a random id is used (fine for one instance).",
    );
  }
  if (errors.length)
    throw new Error(`Invalid realtime-server configuration:\n- ${errors.join("\n- ")}`);

  return {
    warnings,
    config: {
      port: e.PORT,
      host: e.HOST,
      corsOrigins,
      databaseUrl: e.DATABASE_URL,
      dbPoolMax: e.DATABASE_POOL_MAX,
      redisUrl: e.REDIS_URL,
      instanceId: e.INSTANCE_ID ?? `rt-${randomBytes(4).toString("hex")}`,
      trustProxy: e.TRUST_PROXY === "1" || e.TRUST_PROXY === "true",
      maxConnectionsPerIp: e.MAX_CONNECTIONS_PER_IP,
      timeScale: e.GAME_TIME_SCALE,
      lobbyGraceMs: e.LOBBY_GRACE_MS,
      takeoverMs: e.TAKEOVER_MS,
      abandonMs: e.ABANDON_MS,
      logLevel: e.LOG_LEVEL,
    },
  };
}
