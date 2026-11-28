import {
  advance,
  createMatch,
  currentRound,
  replaceWithBot,
  revealRole,
  submitGuess,
  type BotDifficulty,
  type EngineContext,
  type EngineErrorCode,
  type EngineResult,
  type MatchPhase,
  type MatchPlayer,
  type MatchSettings,
  type MatchState,
  type PhaseTimings,
  DEFAULT_TIMINGS,
} from "./match";
import { BOT_PROFILES, chooseSuspect, randomDelay } from "./bots";
import { createCryptoRng, createSeededRng, type Rng } from "./rng";
import { GUESSER_ROLE } from "./roles";
import { toPublicRoundResult, type PublicRoundResult } from "./views";

export interface Scheduler {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realScheduler: Scheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export type MatchEvent =
  | { type: "phase-changed"; from: MatchPhase | null; to: MatchPhase; round: number }
  | { type: "role-revealed"; playerId: string; round: number }
  | { type: "round-result"; result: PublicRoundResult }
  | { type: "completed" };

export interface MatchControllerOptions {
  id: string;
  players: readonly MatchPlayer[];
  settings: MatchSettings;
  timings?: Partial<PhaseTimings>;
  /** Multiplies every duration (bots included). 1 = normal; tests use small values. */
  timeScale?: number;
  /** Role dealing randomness. Defaults to a CSPRNG. */
  rng?: Rng;
  /** Bot behaviour randomness (not security relevant). */
  botRng?: Rng;
  now?: () => number;
  scheduler?: Scheduler;
  onEvent?: (event: MatchEvent, state: MatchState) => void;
}

/**
 * Runs a match: owns the state, drives timed transitions and bot players.
 * Environment-agnostic — used by the realtime server (authoritative online play)
 * and by the browser for offline bot / pass-and-play matches.
 */
export class MatchController {
  private state: MatchState;
  private readonly timings: PhaseTimings;
  private readonly rng: Rng;
  private readonly botRng: Rng;
  private readonly now: () => number;
  private readonly scheduler: Scheduler;
  private readonly onEvent: MatchControllerOptions["onEvent"];
  private readonly timeScale: number;
  private phaseTimer: unknown = null;
  private botTimers = new Set<unknown>();
  private disposed = false;
  private paused = false;

  constructor(opts: MatchControllerOptions) {
    this.timeScale = opts.timeScale ?? 1;
    const t = { ...DEFAULT_TIMINGS, ...opts.timings };
    const scale = (ms: number | null) => (ms === null ? null : Math.round(ms * this.timeScale));
    this.timings = {
      starting: scale(t.starting)!,
      shuffling: scale(t.shuffling)!,
      distribution: scale(t.distribution)!,
      revealTimeout: scale(t.revealTimeout),
      resultAuto: scale(t.resultAuto),
      nextRound: scale(t.nextRound)!,
    };
    this.rng = opts.rng ?? createCryptoRng();
    this.botRng = opts.botRng ?? createSeededRng(Date.now() ^ 0x5bd1e995);
    this.now = opts.now ?? (() => Date.now());
    this.scheduler = opts.scheduler ?? realScheduler;
    this.onEvent = opts.onEvent;
    const settings: MatchSettings = {
      ...opts.settings,
      guessTimeoutMs:
        opts.settings.guessTimeoutMs === null
          ? null
          : Math.round(opts.settings.guessTimeoutMs * this.timeScale),
    };
    this.state = createMatch({ id: opts.id, players: opts.players, settings }, this.ctx());
  }

  /** Begin the match (emits the STARTING phase and schedules the first transition). */
  start(): void {
    this.emit({ type: "phase-changed", from: null, to: this.state.phase, round: 0 });
    this.onPhaseEntered();
  }

  getState(): Readonly<MatchState> {
    return this.state;
  }

  revealRole(playerId: string): EngineResult {
    return this.apply(revealRole(this.state, playerId, this.ctx()), () =>
      this.emit({ type: "role-revealed", playerId, round: currentRound(this.state)?.number ?? 0 }),
    );
  }

  submitGuess(playerId: string, targetId: string, roundNumber?: number): EngineResult {
    return this.apply(submitGuess(this.state, playerId, targetId, this.ctx(), roundNumber));
  }

  /** Explicit "Next round" (host button / pass-and-play). Only valid in ROUND_RESULT. */
  nextRound(roundNumber?: number): EngineResult {
    if (this.state.phase !== "ROUND_RESULT") {
      return { ok: false, error: "WRONG_PHASE", state: this.state, changed: false };
    }
    const round = currentRound(this.state);
    if (roundNumber !== undefined && round && round.number !== roundNumber) {
      return { ok: false, error: "STALE_ROUND", state: this.state, changed: false };
    }
    return this.apply(advance(this.state, this.ctx(), this.state.phaseSeq));
  }

  /** Seat taken over by a bot; if it's their turn to act, the bot acts. */
  replaceWithBot(playerId: string, difficulty: BotDifficulty = "medium"): void {
    if (this.disposed) return;
    this.state = replaceWithBot(this.state, playerId, difficulty);
    this.scheduleBots();
  }

  /** A disconnected human came back: hand their seat back from the bot. */
  restoreHuman(playerId: string): void {
    if (this.disposed) return;
    this.state = {
      ...this.state,
      players: this.state.players.map((p) =>
        p.id === playerId ? { id: p.id, name: p.name, avatar: p.avatar, isBot: false } : p,
      ),
    };
  }

  isBot(playerId: string): boolean {
    return this.state.players.find((p) => p.id === playerId)?.isBot ?? false;
  }

  /** Freeze timers (e.g. pass-and-play privacy screens). */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (paused) this.clearTimers();
    else this.onPhaseEntered();
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimers();
  }

  private ctx(): EngineContext {
    return { now: this.now(), rng: this.rng, timings: this.timings };
  }

  private apply(result: EngineResult, onChanged?: () => void): EngineResult {
    if (this.disposed)
      return { ok: false, error: "INVALID_MATCH", state: this.state, changed: false };
    if (!result.ok || !result.changed) return result;
    const before = this.state;
    this.state = result.state;
    onChanged?.();
    if (before.phaseSeq !== this.state.phaseSeq) this.handleTransition(before);
    return result;
  }

  private handleTransition(before: MatchState): void {
    const round = currentRound(this.state);
    // Emit intermediate phases too (a single action can traverse more than one).
    this.emit({
      type: "phase-changed",
      from: before.phase,
      to: this.state.phase,
      round: round?.number ?? 0,
    });
    if (this.state.phase === "ROUND_RESULT" && round) {
      const result = toPublicRoundResult(round);
      if (result) this.emit({ type: "round-result", result });
    }
    if (this.state.phase === "GAME_COMPLETED") this.emit({ type: "completed" });
    this.onPhaseEntered();
  }

  private onPhaseEntered(): void {
    this.clearTimers();
    if (this.disposed || this.paused) return;
    const { phaseDeadline, phaseSeq } = this.state;
    if (phaseDeadline !== null) {
      const ms = Math.max(0, phaseDeadline - this.now());
      this.phaseTimer = this.scheduler.setTimeout(() => {
        this.phaseTimer = null;
        this.apply(advance(this.state, this.ctx(), phaseSeq));
      }, ms);
    }
    this.scheduleBots();
  }

  private scheduleBots(): void {
    if (this.disposed || this.paused) return;
    const state = this.state;
    const round = currentRound(state);
    if (!round) return;
    const seq = state.phaseSeq;
    if (state.phase === "ROLE_DISTRIBUTION" || state.phase === "SECRET_ROLE_REVEAL") {
      for (const p of state.players) {
        if (!p.isBot || round.revealed.includes(p.id)) continue;
        const profile = BOT_PROFILES[p.botDifficulty ?? "medium"];
        this.later(randomDelay(profile.revealDelay, this.botRng), () => {
          if (this.state.rounds.length === round.number && this.isBot(p.id)) this.revealRole(p.id);
        });
      }
    }
    if (state.phase === "POLICE_GUESS" && !round.guess) {
      const policeId = Object.entries(round.assignments).find(([, r]) => r === GUESSER_ROLE)?.[0];
      const police = state.players.find((p) => p.id === policeId);
      if (!police?.isBot) return;
      const difficulty = police.botDifficulty ?? "medium";
      this.later(randomDelay(BOT_PROFILES[difficulty].guessDelay, this.botRng), () => {
        if (this.state.phaseSeq !== seq || !this.isBot(police.id)) return;
        // Only public information crosses into the bot's decision.
        const history = this.state.rounds
          .map(toPublicRoundResult)
          .filter((r): r is PublicRoundResult => r !== null);
        const target = chooseSuspect(
          { selfId: police.id, candidateIds: this.state.players.map((p) => p.id), history },
          difficulty,
          this.botRng,
        );
        this.submitGuess(police.id, target, round.number);
      });
    }
  }

  private later(ms: number, fn: () => void): void {
    const handle = this.scheduler.setTimeout(
      () => {
        this.botTimers.delete(handle);
        if (!this.disposed && !this.paused) fn();
      },
      Math.round(ms * this.timeScale),
    );
    this.botTimers.add(handle);
  }

  private clearTimers(): void {
    if (this.phaseTimer !== null) this.scheduler.clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
    for (const h of this.botTimers) this.scheduler.clearTimeout(h);
    this.botTimers.clear();
  }

  private emit(event: MatchEvent): void {
    this.onEvent?.(event, this.state);
  }
}

export type { EngineErrorCode };
