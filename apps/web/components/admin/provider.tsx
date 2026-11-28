"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { io, type Socket } from "socket.io-client";
import {
  ADMIN_NAMESPACE,
  hasPermission,
  type AdminClientToServerEvents,
  type AdminRole,
  type AdminServerToClientEvents,
  type Permission,
} from "@chor-police/shared";
import { adminFetch, setCsrfToken, setUnauthenticatedHandler } from "@/lib/admin/client";
import { realtimeUrl } from "@/lib/net/socket";

export interface AdminMe {
  admin: { id: string; email: string; displayName: string; role: AdminRole; roleLabel: string; mfaEnabled: boolean };
  permissions: Permission[];
  mfaPending: boolean;
  csrfToken: string;
  timezone: string;
  session: { expiresAt: string; idleTimeoutSec: number };
  features: { mfaAvailable: boolean; realtimeConfigured: boolean; realtimeReason: string | null };
}

export type LiveStatus = "off" | "connecting" | "live" | "unavailable";
type AdminSocket = Socket<AdminServerToClientEvents, AdminClientToServerEvents>;
type EventName = keyof AdminServerToClientEvents;
type RawSocket = { on(e: string, h: unknown): void; off(e: string, h: unknown): void };

/**
 * Owns the admin socket and the reference-counted topic subscriptions. A plain object (not React
 * state): components subscribe/unsubscribe imperatively from effects.
 */
class LiveHub {
  socket: AdminSocket | null = null;
  private topics = new Map<string, number>();

  attach(socket: AdminSocket): void {
    this.socket = socket;
  }

  detach(): void {
    this.socket = null;
  }

  on<E extends EventName>(event: E, handler: AdminServerToClientEvents[E]): () => void {
    // socket.io's typed overloads don't accept a generic event name; the cast is local.
    const s = this.socket as unknown as RawSocket | null;
    if (!s) return () => {};
    s.on(event, handler);
    return () => s.off(event, handler);
  }

  add(list: string[]): void {
    const fresh = list.filter((t) => {
      const n = this.topics.get(t) ?? 0;
      this.topics.set(t, n + 1);
      return n === 0;
    });
    if (this.socket?.connected && fresh.length) this.socket.emit("admin:subscribe", { topics: fresh }, () => {});
  }

  remove(list: string[]): void {
    const gone = list.filter((t) => {
      const n = (this.topics.get(t) ?? 1) - 1;
      if (n <= 0) this.topics.delete(t);
      else this.topics.set(t, n);
      return n <= 0;
    });
    if (this.socket?.connected && gone.length) this.socket.emit("admin:unsubscribe", { topics: gone }, () => {});
  }

  /** Re-request every wanted topic (after a (re)connect — server-side membership was lost). */
  resubscribe(): void {
    const all = [...this.topics.keys()];
    if (this.socket?.connected && all.length) this.socket.emit("admin:subscribe", { topics: all }, () => {});
  }
}

interface AdminCtx {
  me: AdminMe;
  can: (p: Permission) => boolean;
  tz: string;
  live: LiveStatus;
  liveError: string | null;
  hub: LiveHub;
  refreshMe: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AdminCtx | null>(null);

export function useAdmin(): AdminCtx {
  const v = use(Ctx);
  if (!v) throw new Error("useAdmin must be used inside AdminProvider");
  return v;
}

export function AdminProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<AdminMe | null>(null);
  const [socketState, setSocketState] = useState<{ status: LiveStatus; error: string | null }>({ status: "connecting", error: null });
  const [hub] = useState(() => new LiveHub());

  const toLogin = useCallback(() => {
    router.replace(`/admin/login?next=${encodeURIComponent(pathname)}`);
  }, [router, pathname]);

  const refreshMe = useCallback(async () => {
    try {
      const data = await adminFetch<AdminMe>("/api/admin/auth/me");
      if (data.mfaPending) {
        router.replace(`/admin/login?step=mfa&next=${encodeURIComponent(pathname)}`);
        return;
      }
      setCsrfToken(data.csrfToken);
      setMe(data);
    } catch {
      toLogin();
    }
  }, [router, pathname, toLogin]);

  const bootstrapped = useRef(false);
  useEffect(() => {
    setUnauthenticatedHandler(toLogin);
    if (!bootstrapped.current) {
      bootstrapped.current = true;
      void refreshMe();
    }
    return () => setUnauthenticatedHandler(null);
  }, [toLogin, refreshMe]);

  // ---- Live socket --------------------------------------------------------------------------
  const canLive = !!me && me.features.realtimeConfigured && hasPermission(me.admin.role, "dashboard:view");
  const adminId = me?.admin.id;
  useEffect(() => {
    if (!canLive) return;
    const socket: AdminSocket = io(`${realtimeUrl()}${ADMIN_NAMESPACE}`, {
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10_000,
      // A fresh single-use ticket for every (re)connection attempt.
      auth: (cb) => {
        adminFetch<{ ticket: string }>("/api/admin/auth/socket-ticket", { method: "POST", body: {} })
          .then((r) => cb({ ticket: r.ticket }))
          .catch(() => cb({}));
      },
    });
    hub.attach(socket);
    let retry: ReturnType<typeof setTimeout> | null = null;
    socket.on("connect", () => {
      setSocketState({ status: "live", error: null });
      hub.resubscribe();
    });
    socket.on("disconnect", () => setSocketState({ status: "connecting", error: null }));
    socket.on("connect_error", (err) => {
      setSocketState({ status: "unavailable", error: err.message });
      // Middleware rejections are not retried automatically by socket.io.
      if (!socket.active) retry = setTimeout(() => socket.connect(), 15_000);
    });
    socket.on("admin:session-ended", () => void refreshMe());
    return () => {
      if (retry) clearTimeout(retry);
      socket.removeAllListeners();
      socket.disconnect();
      hub.detach();
    };
  }, [canLive, adminId, hub, refreshMe]);

  const logout = useCallback(async () => {
    try {
      await adminFetch("/api/admin/auth/logout", { method: "POST", body: {} });
    } finally {
      setCsrfToken(null);
      router.replace("/admin/login");
    }
  }, [router]);

  // Without realtime configured the status is derived, not stored.
  const live: LiveStatus = !me ? "off" : canLive ? socketState.status : "unavailable";
  const liveError = !me ? null : canLive ? socketState.error : me.features.realtimeReason;

  const value = useMemo<AdminCtx | null>(
    () =>
      me
        ? { me, can: (p) => hasPermission(me.admin.role, p), tz: me.timezone, live, liveError, hub, refreshMe, logout }
        : null,
    [me, live, liveError, hub, refreshMe, logout],
  );

  if (!value) return <>{fallback}</>;
  return <Ctx value={value}>{children}</Ctx>;
}

/** Subscribe to admin topics (RBAC-checked server-side) for the lifetime of the caller. */
export function useAdminTopics(topics: string[], live: LiveStatus) {
  const { hub } = useAdmin();
  const key = topics.join("|");
  useEffect(() => {
    if (live !== "live" || !key) return;
    const list = key.split("|");
    hub.add(list);
    return () => hub.remove(list);
  }, [key, live, hub]);
}

/** Listen to one admin socket event while the socket is live. */
export function useAdminEvent<E extends EventName>(event: E, handler: AdminServerToClientEvents[E]) {
  const { hub, live } = useAdmin();
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (live !== "live") return;
    const fn = ((...args: unknown[]) => (ref.current as (...a: unknown[]) => void)(...args)) as AdminServerToClientEvents[E];
    return hub.on(event, fn);
  }, [event, live, hub]);
}
