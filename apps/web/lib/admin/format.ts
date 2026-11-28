/** Display formatting for the admin UI. Timestamps arrive in UTC and render in the dashboard zone. */

const nf = new Intl.NumberFormat("en-US");

export function fmtNum(n: number | null | undefined): string {
  return n === null || n === undefined ? "—" : nf.format(n);
}

export function fmtPct(r: number | null | undefined, digits = 1): string {
  return r === null || r === undefined ? "—" : `${(r * 100).toFixed(digits)}%`;
}

export function fmtDuration(sec: number | null | undefined): string {
  if (sec === null || sec === undefined || Number.isNaN(sec)) return "—";
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function fmtDateTime(value: string | number | Date | null | undefined, tz: string): string {
  if (value === null || value === undefined) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}

export function fmtTime(value: string | number | Date | null | undefined, tz: string): string {
  if (value === null || value === undefined) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date(value));
}

export function fmtDay(date: string): string {
  // date is a local calendar date (YYYY-MM-DD) already computed in the dashboard zone.
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export function fmtRelative(value: string | number | Date | null | undefined, now = Date.now()): string {
  if (value === null || value === undefined) return "—";
  const diff = Math.round((now - new Date(value).getTime()) / 1000);
  if (diff < 5) return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

export function shortId(id: string, keep = 10): string {
  return id.length > keep + 1 ? `${id.slice(0, keep)}…` : id;
}

export const PHASE_LABELS: Record<string, string> = {
  WAITING_FOR_PLAYERS: "Waiting for players",
  READY_CHECK: "Ready check",
  STARTING: "Starting",
  SHUFFLING: "Shuffling",
  ROLE_DISTRIBUTION: "Dealing slips",
  SECRET_ROLE_REVEAL: "Players peeking",
  POLICE_GUESS: "Police guessing",
  ROUND_RESULT: "Round result",
  NEXT_ROUND: "Next round",
  GAME_COMPLETED: "Completed",
};
