/**
 * Date ranges for analytics. Timestamps are stored in UTC; ranges are computed in the dashboard
 * time zone (default Asia/Dhaka) so "today" means the local calendar day, then converted back to
 * UTC instants for indexed range queries. Works for zones with DST.
 */

export const DEFAULT_ADMIN_TIMEZONE = "Asia/Dhaka";

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Offset (ms) of `tz` from UTC at the given instant. */
function tzOffsetMs(instant: number, tz: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/** Calendar date (YYYY-MM-DD) of an instant in `tz`. */
export function localDateOf(instant: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(instant));
}

/** UTC instant of local midnight at the start of `date` (YYYY-MM-DD) in `tz`. */
export function startOfLocalDay(date: string, tz: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`invalid date ${date}`);
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  let instant = guess - tzOffsetMs(guess, tz);
  // Re-check once: the offset may differ at the corrected instant around DST changes.
  const second = guess - tzOffsetMs(instant, tz);
  if (second !== instant) instant = second;
  return new Date(instant);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

export const RANGE_PRESETS = ["today", "yesterday", "7d", "30d", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export interface DateRange {
  preset: RangePreset;
  tz: string;
  /** Inclusive UTC start. */
  from: Date;
  /** Exclusive UTC end. */
  to: Date;
  /** First local date in the range (YYYY-MM-DD). */
  startDate: string;
  /** Last local date in the range (inclusive). */
  endDate: string;
  /** Every local date in the range. */
  days: string[];
}

export const MAX_RANGE_DAYS = 366;

export function resolveDateRange(
  input: { preset?: string | null; start?: string | null; end?: string | null },
  tz: string,
  now = Date.now(),
): DateRange {
  const today = localDateOf(now, tz);
  const preset = (RANGE_PRESETS as readonly string[]).includes(input.preset ?? "")
    ? (input.preset as RangePreset)
    : "7d";
  let startDate: string;
  let endDate: string;
  switch (preset) {
    case "today":
      startDate = endDate = today;
      break;
    case "yesterday":
      startDate = endDate = addDays(today, -1);
      break;
    case "30d":
      startDate = addDays(today, -29);
      endDate = today;
      break;
    case "custom": {
      const re = /^\d{4}-\d{2}-\d{2}$/;
      if (!input.start || !input.end || !re.test(input.start) || !re.test(input.end))
        throw new RangeError("custom range needs start and end (YYYY-MM-DD)");
      startDate = input.start;
      endDate = input.end;
      if (startDate > endDate) throw new RangeError("start must not be after end");
      break;
    }
    default:
      startDate = addDays(today, -6);
      endDate = today;
  }
  const days: string[] = [];
  for (let d = startDate; d <= endDate; d = addDays(d, 1)) {
    days.push(d);
    if (days.length > MAX_RANGE_DAYS) throw new RangeError(`range is limited to ${MAX_RANGE_DAYS} days`);
  }
  return {
    preset,
    tz,
    from: startOfLocalDay(startDate, tz),
    to: startOfLocalDay(addDays(endDate, 1), tz),
    startDate,
    endDate,
    days,
  };
}
