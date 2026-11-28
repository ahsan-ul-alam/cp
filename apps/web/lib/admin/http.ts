import type { NextRequest } from "next/server";
import { maskIp } from "@chor-police/database";
import { ADMIN_SESSION_ABSOLUTE_MS } from "@chor-police/database";
import { secureCookies, sessionCookieName, trustProxy } from "./config";

export const NO_STORE = { "cache-control": "no-store", "x-robots-tag": "noindex" } as const;

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  for (const [k, v] of Object.entries(NO_STORE)) headers.set(k, v);
  return Response.json(data, { ...init, headers });
}

export function errorJson(status: number, error: string, extra: Record<string, unknown> = {}): Response {
  return json({ error, ...extra }, { status });
}

/** Client address for rate limits/audit. Proxy headers are honoured only with TRUST_PROXY=1. */
export function clientAddress(req: Request): string {
  if (trustProxy()) {
    const real = req.headers.get("x-real-ip")?.trim();
    if (real) return real;
    const fwd = req.headers.get("x-forwarded-for")?.split(",").map((s) => s.trim()).filter(Boolean);
    const last = fwd?.[fwd.length - 1];
    if (last) return last;
  }
  return "unknown";
}

export function maskedClientIp(req: Request): string | null {
  const ip = clientAddress(req);
  return ip === "unknown" ? null : maskIp(ip);
}

export function readSessionToken(req: NextRequest): string | null {
  return req.cookies.get(sessionCookieName())?.value ?? null;
}

export function sessionCookieHeader(token: string): string {
  const parts = [
    `${sessionCookieName()}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.floor(ADMIN_SESSION_ABSOLUTE_MS / 1000)}`,
  ];
  if (secureCookies()) parts.push("Secure");
  return parts.join("; ");
}

export function clearSessionCookieHeader(): string {
  const parts = [`${sessionCookieName()}=`, "Path=/", "HttpOnly", "SameSite=Strict", "Max-Age=0"];
  if (secureCookies()) parts.push("Secure");
  return parts.join("; ");
}

/**
 * Same-origin check for state-changing requests (defence in depth on top of SameSite=Strict and
 * the CSRF token). Browsers send Origin on POST/PATCH/DELETE; Sec-Fetch-Site covers the rest.
 */
export function isSameOrigin(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = req.headers.get("origin");
  if (!origin) return site === "same-origin" || site === "none" || site === null;
  const host = (trustProxy() ? req.headers.get("x-forwarded-host") : null) ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export async function readJson<T = unknown>(req: Request, maxBytes = 16 * 1024): Promise<T | null> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) return null;
  try {
    const text = await req.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
