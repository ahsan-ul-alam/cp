/**
 * Server-to-server client for the realtime instances' internal admin API.
 *
 * Every configured instance is queried in parallel. Results are merged so that unique players
 * are de-duplicated across instances (a guest with tabs on two instances counts once), while
 * socket counts are summed. An unreachable instance is reported as such, never as "0 players".
 */
import {
  internalApiToken,
} from "@chor-police/database";
import type {
  AdminErrorEntry,
  AdminRoomDetail,
  AdminRoomSnapshot,
  InternalInstanceOverview,
  RoomStatus,
} from "@chor-police/shared";
import { internalSecret, realtimeInternalUrls } from "./config";

const TIMEOUT_MS = 2500;

export interface InstanceCall<T> {
  url: string;
  ok: boolean;
  status: number | null;
  latencyMs: number | null;
  data: T | null;
  error: string | null;
}

export function realtimeConfigured(): { configured: boolean; reason: string | null } {
  if (realtimeInternalUrls().length === 0) return { configured: false, reason: "REALTIME_INTERNAL_URLS is not set" };
  if (!internalSecret()) return { configured: false, reason: "ADMIN_INTERNAL_SECRET is not set (≥32 chars)" };
  return { configured: true, reason: null };
}

async function call<T>(base: string, path: string, init: RequestInit = {}): Promise<InstanceCall<T>> {
  const secret = internalSecret();
  if (!secret) return { url: base, ok: false, status: null, latencyMs: null, data: null, error: "not configured" };
  const started = performance.now();
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        authorization: `Bearer ${internalApiToken(secret)}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const latencyMs = Math.round((performance.now() - started) * 10) / 10;
    const data = res.headers.get("content-type")?.includes("json") ? ((await res.json()) as T) : null;
    return { url: base, ok: res.ok, status: res.status, latencyMs, data, error: res.ok ? null : `HTTP ${res.status}` };
  } catch (err) {
    const latencyMs = Math.round((performance.now() - started) * 10) / 10;
    const msg = err instanceof Error ? (err.name === "TimeoutError" ? "timeout" : err.message) : String(err);
    return { url: base, ok: false, status: null, latencyMs, data: null, error: msg };
  }
}

function callAll<T>(path: string, init?: RequestInit): Promise<InstanceCall<T>[]> {
  return Promise.all(realtimeInternalUrls().map((u) => call<T>(u, path, init)));
}

export interface LiveOverview {
  configured: boolean;
  reason: string | null;
  instancesTotal: number;
  instancesReachable: number;
  /** null when no instance is reachable (unknown, not zero). */
  onlinePlayers: number | null;
  sockets: number | null;
  playersInMatches: number | null;
  activeRooms: number | null;
  roomsByStatus: Record<RoomStatus, number> | null;
  adminSockets: number | null;
  reconnectsLastHour: number | null;
  instances: Array<
    Omit<InstanceCall<unknown>, "data"> & {
      overview: Omit<InternalInstanceOverview, "onlineGuestIds" | "playersInMatchIds"> | null;
    }
  >;
  onlineGuestIds: Set<string>;
}

export async function getLiveOverview(): Promise<LiveOverview> {
  const cfg = realtimeConfigured();
  const results = cfg.configured ? await callAll<InternalInstanceOverview>("/internal/admin/overview") : [];
  const ok = results.filter((r) => r.ok && r.data);
  const online = new Set<string>();
  const inMatch = new Set<string>();
  const byStatus: Record<RoomStatus, number> = { lobby: 0, "in-game": 0, completed: 0 };
  let sockets = 0;
  let rooms = 0;
  let admins = 0;
  let reconnects = 0;
  for (const r of ok) {
    const d = r.data!;
    d.onlineGuestIds.forEach((id) => online.add(id));
    d.playersInMatchIds.forEach((id) => inMatch.add(id));
    sockets += d.sockets;
    rooms += d.activeRooms;
    admins += d.adminSockets;
    reconnects += d.metrics.reconnectsLastHour;
    for (const k of Object.keys(byStatus) as RoomStatus[]) byStatus[k] += d.roomsByStatus[k] ?? 0;
  }
  const any = ok.length > 0;
  return {
    configured: cfg.configured,
    reason: cfg.reason,
    instancesTotal: results.length,
    instancesReachable: ok.length,
    onlinePlayers: any ? online.size : null,
    sockets: any ? sockets : null,
    playersInMatches: any ? inMatch.size : null,
    activeRooms: any ? rooms : null,
    roomsByStatus: any ? byStatus : null,
    adminSockets: any ? admins : null,
    reconnectsLastHour: any ? reconnects : null,
    instances: results.map((r) => {
      const { data, ...rest } = r;
      if (!data) return { ...rest, overview: null };
      // Strip guest ids before anything leaves the server.
      const { onlineGuestIds: _a, playersInMatchIds: _b, ...overview } = data;
      void _a;
      void _b;
      return { ...rest, overview };
    }),
    onlineGuestIds: online,
  };
}

export async function getLiveRooms(): Promise<{
  configured: boolean;
  reachable: number;
  total: number;
  rooms: AdminRoomSnapshot[];
  errors: string[];
}> {
  const cfg = realtimeConfigured();
  if (!cfg.configured) return { configured: false, reachable: 0, total: 0, rooms: [], errors: [cfg.reason!] };
  const results = await callAll<{ rooms: AdminRoomSnapshot[] }>("/internal/admin/rooms");
  return {
    configured: true,
    reachable: results.filter((r) => r.ok).length,
    total: results.length,
    rooms: results.flatMap((r) => r.data?.rooms ?? []).sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    errors: results.filter((r) => !r.ok).map((r) => `${r.url}: ${r.error}`),
  };
}

export async function getLiveRoom(code: string): Promise<AdminRoomDetail | null> {
  if (!realtimeConfigured().configured) return null;
  const results = await callAll<AdminRoomDetail>(`/internal/admin/rooms/${encodeURIComponent(code)}`);
  return results.find((r) => r.ok && r.data)?.data ?? null;
}

export type CloseRoomResult =
  | { ok: true; instance: string }
  | { ok: false; reason: "not_found" | "not_abandoned" | "unavailable" };

export async function closeLiveRoom(
  code: string,
  body: { reason: string; onlyIfAbandoned: boolean; actor: string },
): Promise<CloseRoomResult> {
  if (!realtimeConfigured().configured) return { ok: false, reason: "unavailable" };
  const results = await callAll<{ closed: boolean; error?: string }>(
    `/internal/admin/rooms/${encodeURIComponent(code)}/close`,
    { method: "POST", body: JSON.stringify(body) },
  );
  const hit = results.find((r) => r.ok && r.data?.closed);
  if (hit) return { ok: true, instance: hit.url };
  if (results.some((r) => r.status === 409)) return { ok: false, reason: "not_abandoned" };
  if (results.every((r) => r.status === 404)) return { ok: false, reason: "not_found" };
  return { ok: false, reason: results.some((r) => r.status === 404) ? "not_found" : "unavailable" };
}

/** Tell every instance about a moderation change (updates identity caches, drops sockets). */
export async function pushGuestModeration(
  guestId: string,
  body: { status: string; suspendedUntil: string | null; disconnect: boolean; tokenRevoked: boolean },
): Promise<{ instancesNotified: number; instancesTotal: number; socketsClosed: number }> {
  if (!realtimeConfigured().configured) return { instancesNotified: 0, instancesTotal: 0, socketsClosed: 0 };
  const results = await callAll<{ socketsClosed: number }>(
    `/internal/admin/guests/${encodeURIComponent(guestId)}/moderation`,
    { method: "POST", body: JSON.stringify(body) },
  );
  return {
    instancesNotified: results.filter((r) => r.ok).length,
    instancesTotal: results.length,
    socketsClosed: results.reduce((a, r) => a + (r.data?.socketsClosed ?? 0), 0),
  };
}

export async function getLiveErrors(): Promise<AdminErrorEntry[]> {
  if (!realtimeConfigured().configured) return [];
  const results = await callAll<{ errors: AdminErrorEntry[] }>("/internal/admin/errors");
  return results.flatMap((r) => r.data?.errors ?? []).sort((a, b) => b.at - a.at).slice(0, 100);
}
