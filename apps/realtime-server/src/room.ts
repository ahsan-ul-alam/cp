import { randomUUID } from "node:crypto";
import {
  computeMatchStats,
  computeStandings,
  currentRound,
  MatchController,
  PLAYER_COUNT,
  privateRoleFor,
  toPublicView,
  type EngineErrorCode,
  type GamePhase,
  type MatchEvent,
  type MatchState,
  type PhaseTimings,
} from "@chor-police/game-engine";
import {
  roomSettingsSchema,
  type Ack,
  type ErrorCode,
  type JoinedRoomData,
  type PlayerProfileInput,
  type PrivateRoleMessage,
  type PublicRoomListing,
  type RoomPlayerView,
  type RoomSettings,
  type RoomStatus,
  type RoomView,
  type RoomCloseReason,
} from "@chor-police/shared";
import type { ServerConfig } from "./config";
import type { Logger } from "./logger";
import type { Persistence } from "./persistence";
import type { ClientSocket, IO } from "./types";

interface Seat {
  id: string;
  name: string;
  avatar: string;
  seat: number;
  isReady: boolean;
  /** Played by a bot (took over after a disconnect or a mid-match leave). */
  isBot: boolean;
  /** Left voluntarily mid-match — seat stays a bot until the match ends. */
  left: boolean;
  connected: boolean;
  socketId: string | null;
}

export interface RoomDeps {
  io: IO;
  config: ServerConfig;
  persistence: Persistence;
  log: Logger;
  now: () => number;
  onClosed: (room: Room) => void;
  onListingChanged: (room: Room) => void;
}

export function fail<T = undefined>(code: ErrorCode, message?: string): Ack<T> {
  return { ok: false, error: { code, message: message ?? code } };
}
const OK: Ack = { ok: true, data: undefined };

const ENGINE_ERRORS: Record<EngineErrorCode, ErrorCode> = {
  WRONG_PHASE: "WRONG_PHASE",
  NOT_A_PLAYER: "NOT_A_PLAYER",
  NOT_POLICE: "NOT_POLICE",
  INVALID_TARGET: "INVALID_TARGET",
  ALREADY_GUESSED: "ALREADY_GUESSED",
  STALE_ROUND: "STALE_ROUND",
  INVALID_MATCH: "INVALID_MATCH",
};

const SPEED: Record<RoomSettings["animationSpeed"], number> = { slow: 1.4, normal: 1, fast: 0.6 };

/** Server phase durations follow the room's animation settings so visuals and state stay in step. */
export function timingsFor(settings: RoomSettings): Partial<PhaseTimings> {
  if (settings.skipCinematics) {
    return {
      starting: 500,
      shuffling: 700,
      distribution: 400,
      nextRound: 300,
      revealTimeout: 20_000,
      resultAuto: 12_000,
    };
  }
  const m = SPEED[settings.animationSpeed];
  return {
    starting: Math.round(1500 * m),
    shuffling: Math.round(3200 * m),
    distribution: Math.round(1400 * m),
    nextRound: 800,
    revealTimeout: 20_000,
    resultAuto: 15_000,
  };
}

const MAX_ACTION_CACHE = 500;

export class Room {
  readonly createdAt: number;
  hostId: string;
  settings: RoomSettings;
  status: RoomStatus = "lobby";
  private seats: Seat[] = [];
  private controller: MatchController | null = null;
  private matchId: string | null = null;
  private seatTimers = new Map<string, NodeJS.Timeout>();
  private abandonTimer: NodeJS.Timeout | null = null;
  private actionCache = new Map<string, Ack<unknown>>();
  private closed = false;

  constructor(
    readonly code: string,
    hostId: string,
    settings: RoomSettings,
    private readonly deps: RoomDeps,
  ) {
    this.hostId = hostId;
    this.settings = settings;
    this.createdAt = deps.now();
  }

  // ---- Channels ------------------------------------------------------------------------------

  private get channel(): string {
    return `room:${this.code}`;
  }
  private playerChannel(id: string): string {
    return `player:${this.code}:${id}`;
  }

  // ---- Queries -------------------------------------------------------------------------------

  has(guestId: string): boolean {
    return this.seats.some((s) => s.id === guestId);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  get playerCount(): number {
    return this.seats.length;
  }

  get phase(): GamePhase {
    if (this.controller) return this.controller.getState().phase;
    return this.seats.length < PLAYER_COUNT ? "WAITING_FOR_PLAYERS" : "READY_CHECK";
  }

  listing(): PublicRoomListing | null {
    if (!this.settings.isPublic || this.status !== "lobby" || this.seats.length >= PLAYER_COUNT)
      return null;
    const host = this.seats.find((s) => s.id === this.hostId);
    return {
      code: this.code,
      hostName: host?.name ?? "?",
      playerCount: this.seats.length,
      totalRounds: this.settings.totalRounds,
    };
  }

  toView(): RoomView {
    const now = this.deps.now();
    const state = this.controller?.getState();
    const players: RoomPlayerView[] = this.seats
      .slice()
      .sort((a, b) => a.seat - b.seat)
      .map((s) => ({
        id: s.id,
        name: s.name,
        avatar: s.avatar,
        seat: s.seat,
        isHost: s.id === this.hostId,
        isReady: s.id === this.hostId || s.isReady,
        connected: s.connected,
        isBot: state ? (state.players.find((p) => p.id === s.id)?.isBot ?? s.isBot) : s.isBot,
      }));
    return {
      code: this.code,
      status: this.status,
      phase: this.phase,
      hostId: this.hostId,
      players,
      settings: this.settings,
      match: state ? toPublicView(state, now) : null,
      serverNow: now,
    };
  }

  privateRole(guestId: string): PrivateRoleMessage | null {
    if (!this.controller || !this.matchId) return null;
    const state = this.controller.getState();
    if (state.phase === "GAME_COMPLETED") return null;
    const r = privateRoleFor(state, guestId);
    return r ? { matchId: this.matchId, round: r.round, role: r.role } : null;
  }

  // ---- Membership ----------------------------------------------------------------------------

  join(guestId: string, profile: PlayerProfileInput, socket: ClientSocket): Ack<JoinedRoomData> {
    if (this.closed) return fail("ROOM_NOT_FOUND");
    const existing = this.seats.find((s) => s.id === guestId);
    if (existing) {
      if (this.status === "lobby") {
        existing.name = profile.name;
        existing.avatar = profile.avatar;
      }
      return this.reconnect(guestId, socket);
    }
    if (this.status !== "lobby") return fail("ROOM_IN_GAME");
    if (this.seats.length >= PLAYER_COUNT) return fail("ROOM_FULL");
    const taken = new Set(this.seats.map((s) => s.seat));
    let seatNo = 0;
    while (taken.has(seatNo)) seatNo++;
    const seat: Seat = {
      id: guestId,
      name: profile.name,
      avatar: profile.avatar,
      seat: seatNo,
      isReady: false,
      isBot: false,
      left: false,
      connected: false,
      socketId: null,
    };
    this.seats.push(seat);
    this.attach(seat, socket);
    const view = this.toView();
    const me = view.players.find((p) => p.id === guestId)!;
    socket.to(this.channel).emit("player:joined", me);
    this.broadcast();
    this.deps.onListingChanged(this);
    return { ok: true, data: { room: this.toView(), playerId: guestId, privateRole: null } };
  }

  reconnect(guestId: string, socket: ClientSocket): Ack<JoinedRoomData> {
    const seat = this.seats.find((s) => s.id === guestId);
    if (!seat || this.closed) return fail("NOT_IN_ROOM");
    if (seat.left) return fail("NOT_IN_ROOM", "You left this match");
    this.attach(seat, socket);
    if (this.controller && seat.isBot) {
      // Reclaim the seat from the bot that was keeping it warm.
      seat.isBot = false;
      this.controller.restoreHuman(seat.id);
    }
    this.deps.io
      .to(this.channel)
      .emit("player:connection-updated", { playerId: guestId, connected: true });
    this.broadcast();
    return {
      ok: true,
      data: { room: this.toView(), playerId: guestId, privateRole: this.privateRole(guestId) },
    };
  }

  private attach(seat: Seat, socket: ClientSocket): void {
    if (seat.socketId && seat.socketId !== socket.id) {
      // Same identity opened in another tab/device: newest connection wins, no duplicate seat.
      const old = this.deps.io.sockets.sockets.get(seat.socketId);
      if (old) {
        old.emit("session:replaced");
        old.leave(this.channel);
        old.leave(this.playerChannel(seat.id));
        old.data.roomCode = null;
        old.disconnect(true);
      }
    }
    seat.socketId = socket.id;
    seat.connected = true;
    socket.data.roomCode = this.code;
    void socket.join([this.channel, this.playerChannel(seat.id)]);
    this.clearSeatTimer(seat.id);
    this.cancelAbandon();
  }

  /** Socket dropped (network, reload, tab closed). Seat is kept for a grace period. */
  handleDisconnect(guestId: string, socketId: string): void {
    const seat = this.seats.find((s) => s.id === guestId);
    if (!seat || seat.socketId !== socketId) return;
    seat.connected = false;
    seat.socketId = null;
    this.ensureHost();
    this.deps.io
      .to(this.channel)
      .emit("player:connection-updated", { playerId: guestId, connected: false });

    if (this.status === "lobby") {
      this.setSeatTimer(guestId, this.deps.config.lobbyGraceMs, () =>
        this.removeSeat(guestId, "timeout"),
      );
    } else if (this.status === "in-game" && this.controller) {
      // Don't stall the table waiting for someone who isn't there.
      this.autoRevealDisconnected();
      this.setSeatTimer(guestId, this.deps.config.takeoverMs, () => {
        if (!seat.connected && this.controller && this.status === "in-game") {
          seat.isBot = true;
          this.controller.replaceWithBot(seat.id, "medium");
          this.broadcast();
        }
      });
    }
    this.broadcast();
    this.checkAbandon();
  }

  leave(guestId: string, socket: ClientSocket | null): Ack {
    const seat = this.seats.find((s) => s.id === guestId);
    if (!seat) return fail("NOT_IN_ROOM");
    if (socket) {
      socket.leave(this.channel);
      socket.leave(this.playerChannel(guestId));
      socket.data.roomCode = null;
    }
    if (this.status === "in-game" && this.controller) {
      seat.left = true;
      seat.isBot = true;
      seat.connected = false;
      seat.socketId = null;
      this.clearSeatTimer(guestId);
      this.controller.replaceWithBot(guestId, "medium");
      this.deps.io
        .to(this.channel)
        .emit("player:left", { playerId: guestId, reason: "left", replacedByBot: true });
      this.ensureHost();
      this.broadcast();
      this.checkAbandon(true);
    } else {
      this.removeSeat(guestId, "left");
    }
    return OK;
  }

  kick(byId: string, targetId: string): Ack {
    if (byId !== this.hostId) return fail("NOT_HOST");
    if (this.status !== "lobby") return fail("WRONG_PHASE");
    if (targetId === byId) return fail("INVALID_TARGET");
    const seat = this.seats.find((s) => s.id === targetId);
    if (!seat) return fail("NOT_IN_ROOM");
    const sock = seat.socketId ? this.deps.io.sockets.sockets.get(seat.socketId) : undefined;
    this.removeSeat(targetId, "kicked");
    if (sock) {
      sock.emit("player:left", { playerId: targetId, reason: "kicked", replacedByBot: false });
      sock.leave(this.channel);
      sock.leave(this.playerChannel(targetId));
      sock.data.roomCode = null;
    }
    return OK;
  }

  private removeSeat(guestId: string, reason: "left" | "kicked" | "timeout"): void {
    const idx = this.seats.findIndex((s) => s.id === guestId);
    if (idx < 0) return;
    this.seats.splice(idx, 1);
    this.clearSeatTimer(guestId);
    this.deps.io
      .to(this.channel)
      .emit("player:left", { playerId: guestId, reason, replacedByBot: false });
    if (this.seats.filter((s) => !s.isBot).length === 0) {
      this.close("empty");
      return;
    }
    this.ensureHost();
    this.broadcast();
    this.deps.onListingChanged(this);
  }

  /** Host must be a present human. Prefer connected humans, lowest seat first. */
  private ensureHost(): void {
    const host = this.seats.find((s) => s.id === this.hostId);
    if (host && host.connected && !host.isBot && !host.left) return;
    const humans = this.seats.filter((s) => !s.isBot && !s.left).sort((a, b) => a.seat - b.seat);
    const next = humans.find((s) => s.connected) ?? (host && !host.left ? undefined : humans[0]);
    if (next && next.id !== this.hostId) {
      this.hostId = next.id;
      this.deps.log.info("host transferred", { room: this.code });
    }
  }

  // ---- Lobby actions -------------------------------------------------------------------------

  setReady(guestId: string, ready: boolean): Ack {
    const seat = this.seats.find((s) => s.id === guestId);
    if (!seat) return fail("NOT_IN_ROOM");
    if (this.status !== "lobby") return fail("WRONG_PHASE");
    if (seat.isReady === ready) return OK;
    seat.isReady = ready;
    this.broadcast();
    return OK;
  }

  updateSettings(guestId: string, partial: Partial<RoomSettings>): Ack {
    if (!this.has(guestId)) return fail("NOT_IN_ROOM");
    if (guestId !== this.hostId) return fail("NOT_HOST");
    if (this.status !== "lobby") return fail("SETTINGS_LOCKED");
    const merged = roomSettingsSchema.safeParse({ ...this.settings, ...partial });
    if (!merged.success) return fail("INVALID_PAYLOAD", "Invalid settings");
    this.settings = merged.data;
    for (const s of this.seats) if (s.id !== this.hostId) s.isReady = false;
    this.broadcast();
    this.deps.onListingChanged(this);
    return OK;
  }

  // ---- Match actions (all idempotent on actionId) --------------------------------------------

  private withAction<T>(guestId: string, actionId: string, fn: () => Ack<T>): Ack<T> {
    const key = `${guestId}:${actionId}`;
    const cached = this.actionCache.get(key);
    if (cached) return cached as Ack<T>;
    const result = fn();
    this.actionCache.set(key, result as Ack<unknown>);
    if (this.actionCache.size > MAX_ACTION_CACHE) {
      const oldest = this.actionCache.keys().next().value;
      if (oldest !== undefined) this.actionCache.delete(oldest);
    }
    return result;
  }

  start(guestId: string, actionId: string): Ack {
    return this.withAction(guestId, actionId, () => {
      if (!this.has(guestId)) return fail("NOT_IN_ROOM");
      if (guestId !== this.hostId) return fail("NOT_HOST");
      if (this.status !== "lobby") return fail("WRONG_PHASE");
      if (this.seats.length < PLAYER_COUNT) return fail("NOT_ENOUGH_PLAYERS");
      if (this.seats.some((s) => !s.connected))
        return fail("PLAYERS_NOT_READY", "Someone is disconnected");
      if (this.seats.some((s) => s.id !== this.hostId && !s.isReady))
        return fail("PLAYERS_NOT_READY");
      this.beginMatch();
      return OK;
    });
  }

  private beginMatch(): void {
    const ordered = this.seats.slice().sort((a, b) => a.seat - b.seat);
    this.matchId = randomUUID();
    const settings = this.settings;
    this.status = "in-game";
    this.actionCache.clear();
    this.controller = new MatchController({
      id: this.matchId,
      players: ordered.map((s) => ({ id: s.id, name: s.name, avatar: s.avatar, isBot: false })),
      settings: {
        totalRounds: settings.totalRounds,
        guessTimeoutMs: settings.guessTimerSec === 0 ? null : settings.guessTimerSec * 1000,
        rules: settings.rules,
      },
      timings: timingsFor(settings),
      timeScale: this.deps.config.timeScale,
      now: this.deps.now,
      onEvent: (event, state) => this.onMatchEvent(event, state),
    });
    this.deps.persistence.matchStarted({
      matchId: this.matchId,
      roomCode: this.code,
      isPublic: settings.isPublic,
      startedAt: new Date(this.deps.now()),
      settings: { ...settings, rules: settings.rules },
      participants: ordered.map((s) => ({
        seat: s.seat,
        playerKey: s.id,
        name: s.name,
        avatar: s.avatar,
        isBot: false,
      })),
    });
    this.deps.onListingChanged(this);
    this.deps.log.info("match started", {
      room: this.code,
      matchId: this.matchId,
      rounds: settings.totalRounds,
    });
    this.controller.start();
  }

  revealRole(guestId: string, round: number, actionId: string): Ack {
    return this.withAction(guestId, actionId, () => {
      const ctl = this.controller;
      if (!ctl || this.status !== "in-game") return fail("WRONG_PHASE");
      if ((currentRound(ctl.getState())?.number ?? 0) !== round) return fail("STALE_ROUND");
      return this.engineAck(ctl.revealRole(guestId));
    });
  }

  submitGuess(guestId: string, round: number, targetId: string, actionId: string): Ack {
    return this.withAction(guestId, actionId, () => {
      const ctl = this.controller;
      if (!ctl || this.status !== "in-game") return fail("WRONG_PHASE");
      return this.engineAck(ctl.submitGuess(guestId, targetId, round));
    });
  }

  nextRound(guestId: string, round: number, actionId: string): Ack {
    return this.withAction(guestId, actionId, () => {
      if (!this.has(guestId)) return fail("NOT_IN_ROOM");
      if (guestId !== this.hostId) return fail("NOT_HOST");
      const ctl = this.controller;
      if (!ctl || this.status !== "in-game") return fail("WRONG_PHASE");
      return this.engineAck(ctl.nextRound(round));
    });
  }

  rematch(guestId: string, actionId: string): Ack {
    return this.withAction(guestId, actionId, () => {
      if (!this.has(guestId)) return fail("NOT_IN_ROOM");
      if (guestId !== this.hostId) return fail("NOT_HOST");
      if (this.status !== "completed") return fail("WRONG_PHASE");
      this.controller?.dispose();
      this.controller = null;
      this.matchId = null;
      // Bots only kept seats warm for people who left; they don't follow into the rematch.
      for (const s of this.seats.filter((x) => x.isBot || x.left)) this.clearSeatTimer(s.id);
      this.seats = this.seats.filter((s) => !s.isBot && !s.left);
      for (const s of this.seats) s.isReady = false;
      this.status = "lobby";
      this.ensureHost();
      this.broadcast();
      this.deps.onListingChanged(this);
      return OK;
    });
  }

  private engineAck(res: { ok: boolean; error?: EngineErrorCode }): Ack {
    if (res.ok) return OK;
    return fail(ENGINE_ERRORS[res.error ?? "INVALID_MATCH"]);
  }

  // ---- Engine events → network ---------------------------------------------------------------

  private onMatchEvent(event: MatchEvent, state: MatchState): void {
    const io = this.deps.io;
    const now = this.deps.now();
    switch (event.type) {
      case "phase-changed": {
        io.to(this.channel).emit("game:phase-changed", {
          phase: event.to,
          round: event.round,
          deadline: state.phaseDeadline,
          serverNow: now,
        });
        if (event.to === "ROLE_DISTRIBUTION") this.sendPrivateRoles();
        if (event.to === "SECRET_ROLE_REVEAL") queueMicrotask(() => this.autoRevealDisconnected());
        if (event.to === "POLICE_GUESS") {
          const view = toPublicView(state, now);
          if (view.policeId) {
            io.to(this.channel).emit("game:guess-open", {
              round: event.round,
              policeId: view.policeId,
              deadline: state.phaseDeadline,
              serverNow: now,
            });
          }
        }
        break;
      }
      case "round-result": {
        io.to(this.channel).emit("game:round-result", event.result);
        io.to(this.channel).emit("game:scoreboard-updated", { totals: { ...state.totals } });
        const round = state.rounds.find((r) => r.number === event.result.number);
        if (this.matchId && round) {
          this.deps.persistence.roundResolved({
            matchId: this.matchId,
            number: round.number,
            outcome: event.result.outcome,
            startedAt: new Date(round.startedAt),
            endedAt: new Date(round.endedAt ?? now),
            assignments: event.result.assignments,
            policeKey: event.result.policeId,
            targetKey: event.result.targetId,
            correct: event.result.correct,
            timedOut: event.result.timedOut,
            points: event.result.points,
            totalsAfter: { ...state.totals },
          });
        }
        break;
      }
      case "completed": {
        this.status = "completed";
        for (const s of this.seats) this.clearSeatTimer(s.id);
        const standings = computeStandings(state.players, state.totals);
        const stats = computeMatchStats(state);
        if (this.matchId) {
          io.to(this.channel).emit("game:completed", { matchId: this.matchId, standings, stats });
          this.deps.persistence.matchCompleted({
            matchId: this.matchId,
            completedAt: new Date(now),
            standings: standings.map((s) => ({
              playerKey: s.playerId,
              total: s.total,
              rank: s.rank,
              isWinner: s.isWinner,
            })),
            stats: stats.map((s) => ({
              playerKey: s.playerId,
              roundsPlayed: s.roundsPlayed,
              roleCounts: s.roleCounts,
              correctGuesses: s.correctGuesses,
              incorrectGuesses: s.incorrectGuesses,
              total: s.total,
            })),
          });
        }
        this.deps.log.info("match completed", { room: this.code, matchId: this.matchId });
        break;
      }
      case "role-revealed":
        break;
    }
    this.broadcast();
  }

  /** Each player receives ONLY their own slip, on their personal channel. */
  private sendPrivateRoles(): void {
    for (const seat of this.seats) {
      const msg = this.privateRole(seat.id);
      if (msg) this.deps.io.to(this.playerChannel(seat.id)).emit("game:private-role", msg);
    }
  }

  private autoRevealDisconnected(): void {
    const ctl = this.controller;
    if (!ctl) return;
    const phase = ctl.getState().phase;
    if (phase !== "SECRET_ROLE_REVEAL") return;
    for (const s of this.seats) if (!s.connected && !s.isBot) ctl.revealRole(s.id);
  }

  // ---- Lifecycle -----------------------------------------------------------------------------

  private broadcast(): void {
    if (this.closed) return;
    this.deps.io.to(this.channel).emit("room:updated", this.toView());
  }

  private setSeatTimer(id: string, ms: number, fn: () => void): void {
    this.clearSeatTimer(id);
    this.seatTimers.set(
      id,
      setTimeout(() => {
        this.seatTimers.delete(id);
        if (!this.closed) fn();
      }, ms),
    );
  }

  private clearSeatTimer(id: string): void {
    const t = this.seatTimers.get(id);
    if (t) clearTimeout(t);
    this.seatTimers.delete(id);
  }

  private checkAbandon(immediateIfNoHumans = false): void {
    const humansPresent = this.seats.some((s) => s.connected && !s.isBot);
    if (humansPresent) return this.cancelAbandon();
    const anyHumanSeat = this.seats.some((s) => !s.left && !s.isBot);
    if (immediateIfNoHumans && !anyHumanSeat) return this.close("abandoned");
    if (!this.abandonTimer) {
      this.abandonTimer = setTimeout(() => {
        this.abandonTimer = null;
        if (!this.seats.some((s) => s.connected && !s.isBot)) this.close("abandoned");
      }, this.deps.config.abandonMs);
    }
  }

  private cancelAbandon(): void {
    if (this.abandonTimer) clearTimeout(this.abandonTimer);
    this.abandonTimer = null;
  }

  close(reason: RoomCloseReason): void {
    if (this.closed) return;
    this.closed = true;
    if (this.controller && this.status === "in-game" && this.matchId) {
      this.deps.persistence.matchAbandoned(this.matchId);
    }
    this.controller?.dispose();
    this.controller = null;
    for (const id of [...this.seatTimers.keys()]) this.clearSeatTimer(id);
    this.cancelAbandon();
    // Tell anyone still at the table, then detach every socket from the room's channels.
    this.deps.io.to(this.channel).emit("room:closed", { reason });
    const channels = [this.channel, ...this.seats.map((s) => this.playerChannel(s.id))];
    this.deps.io.in(this.channel).socketsLeave(channels);
    for (const s of this.seats) {
      const sock = s.socketId ? this.deps.io.sockets.sockets.get(s.socketId) : undefined;
      if (sock) sock.data.roomCode = null;
    }
    this.deps.log.info("room closed", { room: this.code, reason });
    this.deps.onClosed(this);
  }
}
