"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Browser-side helpers for the admin API. All authorization happens on the server. */

export class AdminApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
    readonly body?: Record<string, unknown>,
  ) {
    super(message ?? code);
  }
}

let csrfToken: string | null = null;
let onUnauthenticated: (() => void) | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

export function setUnauthenticatedHandler(fn: (() => void) | null): void {
  onUnauthenticated = fn;
}

export async function adminFetch<T>(
  url: string,
  init: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = init.method ?? "GET";
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    cache: "no-store",
    signal: init.signal,
    headers: {
      accept: "application/json",
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(method !== "GET" && csrfToken ? { "x-csrf-token": csrfToken } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const code = typeof data?.error === "string" ? data.error : `http_${res.status}`;
    if (res.status === 401 && code !== "invalid_credentials" && code !== "invalid_code") onUnauthenticated?.();
    throw new AdminApiError(res.status, code, typeof data?.message === "string" ? data.message : undefined, data ?? undefined);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  if (err instanceof AdminApiError) {
    if (err.message && err.message !== err.code) return err.message;
    const known: Record<string, string> = {
      forbidden: "Your role does not allow this.",
      csrf: "Security token expired — reload the page and try again.",
      database_unavailable: "The database is not configured or unreachable.",
      realtime_unavailable: "The realtime server is unreachable.",
      realtime_not_configured: "Realtime monitoring is not configured.",
      not_found: "Not found.",
      confirmation_mismatch: "The confirmation text does not match.",
      too_many_attempts: "Too many attempts. Wait a minute and try again.",
      locked: "Too many failed attempts. The account is locked for 15 minutes.",
      invalid_credentials: "Incorrect e-mail or password.",
      invalid_code: "That code is not valid. Use the current code from your authenticator.",
      internal_error: "Something went wrong on the server. It has been logged.",
      unauthenticated: "Your session has ended. Sign in again.",
    };
    return known[err.code] ?? `Request failed (${err.code}).`;
  }
  return err instanceof Error ? err.message : String(err);
}

export interface QueryState<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  /** True while a background refresh is running (data already shown). */
  refreshing: boolean;
  updatedAt: number | null;
  reload: () => void;
}

/** Fetch + optional polling. Keeps showing the last good data while refreshing. */
export function useAdminQuery<T>(url: string | null, opts: { refreshMs?: number } = {}): QueryState<T> {
  const [state, setState] = useState<Omit<QueryState<T>, "reload">>({
    data: null,
    error: null,
    loading: url !== null,
    refreshing: false,
    updatedAt: null,
  });
  const [tick, setTick] = useState(0);
  const lastUrl = useRef(url);

  useEffect(() => {
    if (!url) return;
    const ctrl = new AbortController();
    const sameUrl = lastUrl.current === url;
    lastUrl.current = url;
    setState((s) => ({ ...s, loading: !sameUrl || s.data === null, refreshing: sameUrl && s.data !== null, error: sameUrl ? s.error : null, data: sameUrl ? s.data : null }));
    adminFetch<T>(url, { signal: ctrl.signal })
      .then((data) => setState({ data, error: null, loading: false, refreshing: false, updatedAt: Date.now() }))
      .catch((error: unknown) => {
        if (ctrl.signal.aborted) return;
        setState((s) => ({ ...s, error, loading: false, refreshing: false }));
      });
    return () => ctrl.abort();
  }, [url, tick]);

  useEffect(() => {
    if (!url || !opts.refreshMs) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setTick((t) => t + 1);
    }, opts.refreshMs);
    return () => clearInterval(id);
  }, [url, opts.refreshMs]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
