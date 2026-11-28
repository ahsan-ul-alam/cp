import type { Scheduler } from "../src/controller";
import type { MatchPlayer } from "../src/match";

/** Manual clock + scheduler so controller tests are instant and deterministic. */
export class FakeClock implements Scheduler {
  now = 1_000_000;
  private seq = 0;
  private tasks = new Map<number, { at: number; fn: () => void }>();

  setTimeout(fn: () => void, ms: number): unknown {
    const id = ++this.seq;
    this.tasks.set(id, { at: this.now + ms, fn });
    return id;
  }

  clearTimeout(handle: unknown): void {
    this.tasks.delete(handle as number);
  }

  /** Advance time, running due tasks in order (including ones scheduled meanwhile). */
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let nextId: number | null = null;
      let nextAt = Infinity;
      for (const [id, t] of this.tasks) {
        if (t.at <= target && (t.at < nextAt || (t.at === nextAt && id < (nextId ?? Infinity)))) {
          nextAt = t.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const task = this.tasks.get(nextId)!;
      this.tasks.delete(nextId);
      this.now = Math.max(this.now, task.at);
      task.fn();
    }
    this.now = target;
  }

  get pending(): number {
    return this.tasks.size;
  }
}

export function makePlayers(bots = false): MatchPlayer[] {
  return ["a", "b", "c", "d"].map((id) => ({
    id,
    name: id.toUpperCase(),
    avatar: "cat",
    isBot: bots,
    ...(bots ? { botDifficulty: "medium" as const } : {}),
  }));
}
