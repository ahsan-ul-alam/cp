/**
 * Web-process counters for the System page (API failures, latency). Per process, reset on restart.
 */
interface WebMetrics {
  startedAt: number;
  requests: number;
  failures: number;
  /** Failure timestamps (last hour window). */
  recentFailures: number[];
  latencies: number[];
  recentErrors: { at: number; route: string; message: string }[];
}

const g = globalThis as unknown as { __cpWebMetrics?: WebMetrics };
g.__cpWebMetrics ??= {
  startedAt: Date.now(),
  requests: 0,
  failures: 0,
  recentFailures: [],
  latencies: [],
  recentErrors: [],
};
const m = g.__cpWebMetrics;

export function recordRequest(ms: number): void {
  m.requests++;
  m.latencies.push(ms);
  if (m.latencies.length > 500) m.latencies.shift();
}

export function recordFailure(route: string, err: unknown): void {
  m.failures++;
  const now = Date.now();
  m.recentFailures.push(now);
  while (m.recentFailures.length && m.recentFailures[0]! < now - 3_600_000) m.recentFailures.shift();
  m.recentErrors.unshift({ at: now, route, message: err instanceof Error ? err.message : String(err) });
  m.recentErrors.length = Math.min(m.recentErrors.length, 50);
}

export function webMetricsSnapshot() {
  const sorted = [...m.latencies].sort((a, b) => a - b);
  const now = Date.now();
  return {
    startedAt: m.startedAt,
    uptimeSec: Math.round((now - m.startedAt) / 1000),
    requests: m.requests,
    failures: m.failures,
    failuresLastHour: m.recentFailures.filter((t) => t >= now - 3_600_000).length,
    latencyAvgMs: sorted.length ? Math.round((sorted.reduce((a, b) => a + b, 0) / sorted.length) * 10) / 10 : null,
    latencyP95Ms: sorted.length ? Math.round(sorted[Math.floor(sorted.length * 0.95)]! * 10) / 10 : null,
    recentErrors: m.recentErrors.slice(0, 20),
  };
}
