import { describe, expect, it } from "vitest";
import { addDays, localDateOf, resolveDateRange, startOfLocalDay } from "../src/time";

describe("dashboard date ranges", () => {
  // 2026-11-28 01:30 in Dhaka (UTC+6) is still 2026-11-27 in UTC.
  const now = Date.UTC(2026, 10, 27, 19, 30);

  it("computes 'today' as the local calendar day in Asia/Dhaka", () => {
    const r = resolveDateRange({ preset: "today" }, "Asia/Dhaka", now);
    expect(r.startDate).toBe("2026-11-28");
    expect(r.from.toISOString()).toBe("2026-11-27T18:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-11-28T18:00:00.000Z");
    expect(r.days).toEqual(["2026-11-28"]);
  });

  it("handles yesterday, 7d, 30d and custom ranges", () => {
    expect(resolveDateRange({ preset: "yesterday" }, "Asia/Dhaka", now).startDate).toBe("2026-11-27");
    const w = resolveDateRange({ preset: "7d" }, "Asia/Dhaka", now);
    expect(w.days).toHaveLength(7);
    expect(w.startDate).toBe("2026-11-22");
    expect(resolveDateRange({ preset: "30d" }, "Asia/Dhaka", now).days).toHaveLength(30);
    const c = resolveDateRange({ preset: "custom", start: "2026-02-27", end: "2026-03-02" }, "Asia/Dhaka", now);
    expect(c.days).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
  });

  it("rejects invalid custom ranges", () => {
    expect(() => resolveDateRange({ preset: "custom", start: "2026-03-02", end: "2026-03-01" }, "UTC", now)).toThrow(RangeError);
    expect(() => resolveDateRange({ preset: "custom", start: "bad", end: "2026-03-01" }, "UTC", now)).toThrow(RangeError);
    expect(() => resolveDateRange({ preset: "custom", start: "2020-01-01", end: "2026-01-01" }, "UTC", now)).toThrow(/366/);
  });

  it("is correct across DST changes", () => {
    // US DST starts 2026-03-08: that local day is 23 hours long.
    const s = startOfLocalDay("2026-03-08", "America/New_York");
    const e = startOfLocalDay("2026-03-09", "America/New_York");
    expect(s.toISOString()).toBe("2026-03-08T05:00:00.000Z");
    expect(e.toISOString()).toBe("2026-03-09T04:00:00.000Z");
    expect(localDateOf(e.getTime() - 1, "America/New_York")).toBe("2026-03-08");
  });

  it("adds calendar days across month ends", () => {
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});
