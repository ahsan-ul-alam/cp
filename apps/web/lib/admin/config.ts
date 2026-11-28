// Server-only module (node:crypto + Prisma); never import it from a client component.
import { randomBytes } from "node:crypto";
import { DEFAULT_ADMIN_TIMEZONE, isValidTimeZone } from "@chor-police/database";

/**
 * Admin configuration (server-only). Read lazily so tests can set env vars per case.
 *
 *  ADMIN_SESSION_SECRET   ≥32 chars. Signs CSRF tokens. Required in production.
 *  ADMIN_INTERNAL_SECRET  ≥32 chars, shared with the realtime server: internal API bearer and
 *                         admin socket tickets (derived sub-keys).
 *  ADMIN_ENCRYPTION_KEY   ≥32 chars. Encrypts TOTP secrets at rest. MFA is unavailable without it.
 *  REALTIME_INTERNAL_URLS Comma-separated base URLs of every realtime instance (server→server).
 *  ADMIN_TIMEZONE         IANA zone for dashboard dates (default Asia/Dhaka).
 *  ADMIN_COOKIE_SECURE    "1"/"0" to force the Secure cookie flag (default: on in production).
 *  TRUST_PROXY            "1" behind a trusted proxy (X-Real-IP / X-Forwarded-For for rate limits).
 */

const isProd = () => process.env.NODE_ENV === "production";

let devSessionSecret: string | null = null;

function secret(name: string): string | null {
  const v = process.env[name];
  return v && v.length >= 32 ? v : null;
}

export class AdminConfigError extends Error {}

export function sessionSecret(): string {
  const v = secret("ADMIN_SESSION_SECRET");
  if (v) return v;
  if (isProd()) throw new AdminConfigError("ADMIN_SESSION_SECRET (≥32 chars) is required in production");
  // Development only: a per-process secret (CSRF tokens rotate on restart; clients refetch /me).
  devSessionSecret ??= randomBytes(32).toString("base64url");
  return devSessionSecret;
}

export function internalSecret(): string | null {
  return secret("ADMIN_INTERNAL_SECRET");
}

export function encryptionKey(): string | null {
  return secret("ADMIN_ENCRYPTION_KEY");
}

export function adminTimezone(): string {
  const tz = process.env.ADMIN_TIMEZONE;
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_ADMIN_TIMEZONE;
}

export function realtimeInternalUrls(): string[] {
  const raw = process.env.REALTIME_INTERNAL_URLS;
  if (raw !== undefined)
    return raw
      .split(",")
      .map((s) => s.trim().replace(/\/+$/, ""))
      .filter((s) => /^https?:\/\//.test(s));
  return isProd() ? [] : ["http://127.0.0.1:4000"];
}

export function secureCookies(): boolean {
  const v = process.env.ADMIN_COOKIE_SECURE;
  if (v === "1") return true;
  if (v === "0") return false;
  return isProd();
}

export function trustProxy(): boolean {
  return process.env.TRUST_PROXY === "1";
}

export function sessionCookieName(): string {
  // __Host- prefix: Secure, Path=/, no Domain — the browser enforces all three.
  return secureCookies() ? "__Host-cp_admin" : "cp_admin";
}
