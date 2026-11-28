import { z } from "zod";
import {
  actionPayload,
  createRoomPayload,
  guessPayload,
  joinRoomPayload,
  kickPayload,
  readyPayload,
  reconnectPayload,
  roundActionPayload,
  updateSettingsPayload,
  type Ack,
  type ClientToServerEvents,
} from "@chor-police/shared";
import type { Logger } from "./logger";
import type { TokenBucketLimiter } from "./rate-limit";
import { fail } from "./room";
import type { RoomManager } from "./room-manager";
import type { ClientSocket } from "./types";

const emptyObject = z.object({}).passthrough();

interface HandlerDeps {
  manager: RoomManager;
  limiter: TokenBucketLimiter;
  log: Logger;
}

/**
 * Wires every client→server event through the same pipeline:
 * rate limit → schema validation → handler → typed ack. Errors never leak internals.
 */
export function registerHandlers(socket: ClientSocket, deps: HandlerDeps): void {
  const { manager, limiter, log } = deps;
  const guestId = socket.data.guestId;

  function on<S extends z.ZodType, R>(
    event: keyof ClientToServerEvents,
    schema: S,
    handler: (data: z.output<S>) => Ack<R> | Promise<Ack<R>>,
    cost = 1,
  ): void {
    const raw = socket as unknown as {
      on(e: string, fn: (payload: unknown, ack: unknown) => void): void;
    };
    raw.on(event, async (payload: unknown, ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (r: Ack<R>) => void) : () => {};
      if (!limiter.take(socket.id, cost)) return reply(fail("RATE_LIMITED"));
      const parsed = schema.safeParse(payload ?? {});
      if (!parsed.success) return reply(fail("INVALID_PAYLOAD"));
      try {
        reply(await handler(parsed.data));
      } catch (err) {
        log.error("handler error", { event, err: err instanceof Error ? err.stack : String(err) });
        reply(fail("INTERNAL"));
      }
    });
  }

  const room = () => manager.roomOf(guestId);

  on(
    "room:create",
    createRoomPayload,
    (d) => manager.create(guestId, d.profile, d.settings, socket),
    3,
  );
  on("room:join", joinRoomPayload, (d) => manager.join(guestId, d.code, d.profile, socket), 2);
  on("player:reconnect", reconnectPayload, (d) => manager.reconnect(guestId, d.code, socket), 2);
  on("room:leave", emptyObject, () => manager.leave(guestId, socket));
  on(
    "room:list",
    emptyObject,
    async () => ({ ok: true as const, data: await manager.listPublic() }),
    2,
  );
  on(
    "room:update-settings",
    updateSettingsPayload,
    (d) => room()?.updateSettings(guestId, d.settings) ?? fail("NOT_IN_ROOM"),
  );
  on("room:kick", kickPayload, (d) => room()?.kick(guestId, d.playerId) ?? fail("NOT_IN_ROOM"));
  on(
    "player:ready",
    readyPayload,
    (d) => room()?.setReady(guestId, d.ready) ?? fail("NOT_IN_ROOM"),
  );
  on("game:start", actionPayload, (d) => room()?.start(guestId, d.actionId) ?? fail("NOT_IN_ROOM"));
  on(
    "game:role-revealed",
    roundActionPayload,
    (d) => room()?.revealRole(guestId, d.round, d.actionId) ?? fail("NOT_IN_ROOM"),
  );
  on(
    "game:submit-guess",
    guessPayload,
    (d) => room()?.submitGuess(guestId, d.round, d.targetId, d.actionId) ?? fail("NOT_IN_ROOM"),
  );
  on(
    "game:next-round",
    roundActionPayload,
    (d) => room()?.nextRound(guestId, d.round, d.actionId) ?? fail("NOT_IN_ROOM"),
  );
  on(
    "game:rematch",
    actionPayload,
    (d) => room()?.rematch(guestId, d.actionId) ?? fail("NOT_IN_ROOM"),
  );

  socket.on("disconnect", () => {
    limiter.forget(socket.id);
    manager.handleDisconnect(guestId, socket.id);
  });
}
