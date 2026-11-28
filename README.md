# চোর পুলিশ — Chor Police

> ছোটবেলার খাতা ছেঁড়া সেই খেলা, এবার অনলাইনে!

A browser game based on the Bangladeshi paper-slip game **চোর–পুলিশ–ডাকাত–বাবু**. Four players each get one secret slip (Babu, Police, Dakat, Chor). The Police has one guess to find the Chor. The game is played on a 3D classroom desk, with a 2D fallback, in Bengali (default) or English.

**Modes**

| Mode                                                   | Where the game state lives                        | Network                                      |
| ------------------------------------------------------ | ------------------------------------------------- | -------------------------------------------- |
| Online multiplayer (private or public rooms, 4 people) | The realtime server, which owns all game state    | Socket.IO                                    |
| Play with bots (you + 3 bots)                          | Your browser, using the same engine as the server | None. Works offline once the page has loaded |
| Local pass-and-play (4 people, 1 device)               | Your browser, with privacy screens between turns  | None                                         |

---

## Architecture

```
apps/
  web/               Next.js 16 (App Router, Cache Components) — UI, 3D/2D table, offline modes, REST APIs
  realtime-server/   Node + Socket.IO — authoritative rooms & matches (deployable independently)
packages/
  game-engine/       Pure TypeScript: rules engine, CSPRNG shuffle, finite-state machine, bots, views
  shared/            Zod schemas for every client→server payload + typed Socket.IO contracts
  database/          Prisma 7 schema, migrations, repository functions (driver adapter: pg)
e2e/                 Playwright (incl. a real four-browser online match)
```

```
 Browser (React, Zustand, R3F/2D)          Realtime server (Node)                PostgreSQL
 ───────────────────────────────          ───────────────────────────           ──────────
 GameScreen ◄── GameVM ◄── online store ◄─ room:updated (public)   Room ── MatchController ──► queued writes
                                     ◄──── game:private-role (only you)        (game-engine)    (after reveal only)
             actions ──► emit + ack ─────► rate limit → zod → Room method       │
 Bots/Local: MatchController runs in-browser (same engine)              Redis (optional): code registry,
                                                                        public lobby list, Socket.IO adapter
```

### Game engine (`packages/game-engine`)

- **Phases:** `WAITING_FOR_PLAYERS → READY_CHECK` (lobby, owned by the room), then `STARTING → SHUFFLING → ROLE_DISTRIBUTION → SECRET_ROLE_REVEAL → POLICE_GUESS → ROUND_RESULT → NEXT_ROUND … → GAME_COMPLETED`.
- **Pure transitions** (`advance`, `revealRole`, `submitGuess`) return new state or a typed error such as `WRONG_PHASE`, `NOT_POLICE`, `ALREADY_GUESSED` or `STALE_ROUND`. Each transition increments `phaseSeq`, so a stale timer or duplicate trigger has no effect.
- **`MatchController`** adds timers, bot players and events on top of the transitions. It runs unchanged on the server and in the browser.
- **Scoring rules are data**, not code. For each outcome (`correct` / `incorrect`) and each role, a `PointRule` (`base | zero | roleBase×multiplier | fixed | sum`) says what the role scores. There are three presets:
  - `classic` (default): if the guess is wrong, the Chor gets the Police's 800 and the Police gets 0.
  - `chorBonus`
  - `policePenalty`

  Role names and points can be customised and are validated on the server. A Police timeout counts as `timeoutOutcome` (default: incorrect).

- **Shuffling** uses an unbiased Fisher–Yates shuffle with `crypto.getRandomValues` and rejection sampling. Tests use a seeded PRNG.
- **Ties:** players with equal totals share a rank (1, 1, 3, 4), and every top scorer is a winner.

### Bots and difficulty

Bots decide using only a `BotGuessView`: their own id, the candidates, and rounds that have already been revealed publicly. They never receive the current round's slips.

Roles are re-dealt at random every round, so no honest strategy can beat a 1-in-3 chance of finding the Chor. Difficulty therefore changes _behaviour_, not accuracy:

- pacing (how quickly a bot peeks and guesses)
- habits (Medium avoids re-accusing the same player; Hard holds a grudge against the last Chor who escaped)

A test checks that bot Police accuracy stays around 1/3.

### Security and fair play

- **Authority:** the server owns seats, roles, phases, guesses, scores and history. The client only sends intents (`reveal`, `guess`, `next`, …). No event exists for setting a score or a role.
- **Hidden roles:** `toPublicView` never includes the current round's role mapping before it is resolved. Each player's slip is sent only to that player's private Socket.IO channel (`player:<room>:<id>`). A test captures every event each of the four clients receives and checks that none of them can see another player's role before the reveal.
- **Identity:** guests get an opaque id and a 256-bit token. Only `sha256(token)` is stored (compared in constant time). Reconnecting with a forged token gives you a new identity, not someone else's seat.
- **Validation:** every payload is checked with Zod (nicknames are cleaned of control and bidi characters). Each socket has a token-bucket rate limit, each IP has a connection cap, and Socket.IO messages are capped at 16 KB.
- **Origins:** browsers connecting from other origins are rejected (`CORS_ORIGINS`). Socket.IO CORS is restricted to the same list.
- **Replay and races:** critical actions carry an `actionId`. A repeated action returns the cached ack. Guesses are tied to a round number. Simultaneous guesses resolve to exactly one winner (tested).
- **Database:** rounds and their role assignments are written only after the round is resolved, so the database never holds a secret a live player could still use.
- **Pass-and-play:** privacy screens fully cover the table between hand-offs, and the game warns players that a shared screen can't stop someone looking over a shoulder.

### Resilience

| Situation                 | Behaviour                                                                                                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Host disconnects          | The host role passes immediately to the next connected human (lowest seat).                                                                                                         |
| Player reloads or drops   | Their seat is kept. `player:reconnect` restores the room snapshot and their private slip.                                                                                           |
| Player drops in the lobby | The seat is freed after `LOBBY_GRACE_MS`.                                                                                                                                           |
| Player drops mid-match    | If the round is in `SECRET_ROLE_REVEAL`, their reveal is counted automatically. After `TAKEOVER_MS` a bot plays their seat. If they come back, they get the seat back from the bot. |
| Player leaves mid-match   | A bot finishes their seat. Bots don't carry over into a rematch.                                                                                                                    |
| Everyone gone             | The room closes after `ABANDON_MS` and the match is marked `ABANDONED`.                                                                                                             |
| Same identity in two tabs | The newest connection takes the seat; the old one receives `session:replaced`. No duplicate seats.                                                                                  |

### Socket events (`packages/shared/src/events.ts`)

Visibility: **self** means the reply goes only to the sender, **room** means it is broadcast to everyone in the room, **private** means it goes only to the player it concerns, and **host** means only the host may send it.

| Client → server                                                                      | Who can send / where the ack goes |
| ------------------------------------------------------------------------------------ | --------------------------------- |
| `room:create`, `room:join`, `player:reconnect`, `room:list`, `room:leave`            | self                              |
| `room:update-settings`, `room:kick`, `game:start`, `game:next-round`, `game:rematch` | host                              |
| `player:ready`                                                                       | any seated player, lobby only     |
| `game:role-revealed`                                                                 | the player                        |
| `game:submit-guess`                                                                  | the current Police only           |

| Server → client                                                                                                                                                                                               | Visibility  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `session:established`, `session:replaced`, `room:created`, `game:error`                                                                                                                                       | self        |
| `room:updated` (full public snapshot), `player:joined`, `player:left`, `player:connection-updated`, `game:phase-changed`, `game:guess-open`, `game:round-result`, `game:scoreboard-updated`, `game:completed` | room        |
| `game:private-role`                                                                                                                                                                                           | **private** |

### Database (`packages/database/prisma/schema.prisma`)

Tables: `GuestIdentity`, `PlayerProfile`, `PlayerStatistics`, `GameRoom`, `GameMatch`, `GameSettings`, `MatchParticipant`, `GameRound`, `RoundRoleAssignment`, `RoundGuess`, `RoundScore`.

Unique constraints keep the data consistent: one role per participant per round, one participant per role per round, one seat per match, and idempotent round writes. Writes are queued in order for each match and never block gameplay. If they fail, the error is logged.

The database is optional. Without `DATABASE_URL`, everything except statistics and the global leaderboard still works.

### Web app (`apps/web`)

- One `GameScreen` serves all three modes. It is driven by a `GameVM` built from the server snapshot (online) or from local engine state (bots and local). Only the current viewer's slip is ever exposed.
- **3D desk** (React Three Fiber): a procedurally textured wooden desk, an exercise book with a handwritten Bengali score tally, a pencil and an eraser, and four hinged paper slips that tear, fold, shuffle, deal, unfold and lift.
  - Renders with `frameloop="demand"`, so it draws only while something is moving and stops when the tab is hidden.
  - Pixel ratio, shadows and texture sizes depend on the device's quality tier.
  - Textures are disposed when unmounted. A lost WebGL context or a render error switches to the 2D table automatically.
- **2D table:** the same choreography in CSS. It is used when WebGL isn't available or when the player picks "2D".
- **Audio:** every sound is synthesised with the Web Audio API, so there are no asset files or licences. Sounds: shuffle, unfold/fold, click, join, start, select, tick-tock, correct, a comic "wah-wah" for a wrong guess, points, winner, plus optional background music. Audio is unlocked by the player's first interaction and paused while the tab is hidden.
- **Language:** the UI defaults to Bengali (Hind Siliguri, Galada, Bengali digits) and can be switched to English (Outfit, Kalam). Noto Color Emoji is the emoji fallback.
- **Reduced motion:** follows the OS setting by default and can be overridden in Settings.

---

## Getting started

Requirements: Node ≥ 20.9 (22 recommended) and npm. PostgreSQL 15+ and Redis 7 are optional.

```bash
# 1. Install (also generates the Prisma client)
npm install

# 2. Configure (all optional for a first run)
cp apps/realtime-server/.env.example apps/realtime-server/.env
cp apps/web/.env.example apps/web/.env.local
cp packages/database/.env.example packages/database/.env

# 3. Initialise the database (skip to run without stats/leaderboard)
npm run db:migrate          # prisma migrate deploy
#   while changing the schema:  npm run db:migrate:dev

# 4. Run both services (web :3000, realtime :4000)
npm run dev
#   or separately:
npm run dev:server
npm run dev:web
```

Open <http://localhost:3000>. To play online from phones on your LAN, open `http://<your-ip>:3000` and add that origin to `CORS_ORIGINS`.

### Tests

```bash
npm test                    # Vitest: engine, schemas, web view-models, realtime server (real sockets)

# Also run the PostgreSQL + Redis integration tests:
TEST_DATABASE_URL=postgresql://… TEST_REDIS_URL=redis://127.0.0.1:6379 npm test

npx playwright install chromium   # once
npm run test:e2e            # builds the web app, starts both servers, runs Playwright
```

The E2E suite covers:

- a complete bot match on the 3D desk, followed by "play again"
- a complete local pass-and-play match with privacy hand-offs and one correct and one incorrect arrest
- a complete online match with **four independent browser contexts**: lobby, ready-up, correct and incorrect arrests, final results, and a rematch back to the lobby

Playwright uses ports 3100 (web) and 4000 (realtime).

### Production build

```bash
npm run build               # prisma generate + realtime bundle (tsup) + next build
npm run start:server        # node apps/realtime-server/dist/index.js
npm run start:web           # next start
```

## Deployment

> **Production operations:** see the **[Operations Runbook](docs/OPERATIONS.md)**. It covers the exact environment variables, VM deployment with nginx and systemd, Docker Compose, release and rollback, backup and restore, monitoring and alerts, and troubleshooting.
>
> Ready-made files:
>
> - [`deploy/nginx/chor-police.conf`](deploy/nginx/chor-police.conf): HTTPS and WSS for Socket.IO, security headers, rate limits. Verified on nginx 1.28.3.
> - [`deploy/systemd/`](deploy/systemd/): service units (template).
> - [`deploy/backup/pg-backup.sh`](deploy/backup/pg-backup.sh): backups. Verified, including a restore.
> - [`.env.example`](.env.example): Compose settings.
>
> Brand icons are generated from one source file with `npm run brand:assets -- --icon <icon.svg|png> --logo <logo>`.

The two services deploy **independently**. The realtime server must run as a long-lived Node process; serverless platforms are not suitable for it.

1. **Database:** provision PostgreSQL and run `npm run db:migrate` with `DATABASE_URL` set, once per release.
2. **Realtime server:** deploy to a VM, container platform or Fly/Render/Railway-style service.
   - Set `CORS_ORIGINS=https://your-web-domain`, `DATABASE_URL`, and optionally `REDIS_URL`.
   - Terminate TLS at your proxy and allow WebSocket upgrades. Set `TRUST_PROXY=1` only behind a trusted proxy.
   - Liveness: `GET /healthz`. Readiness, which checks the database and Redis: `GET /readyz`. Keep both private; the nginx config hides them.
   - With `NODE_ENV=production` the server refuses to start without an explicit `CORS_ORIGINS`.
   - Docker: `docker build -f apps/realtime-server/Dockerfile -t chor-realtime .`
3. **Web app:** build with `NEXT_PUBLIC_REALTIME_URL=https://your-realtime-domain`. That value is inlined at build time.
   - On Vercel or any Next.js host, use the `apps/web` root with this monorepo.
   - Docker: `docker build -f apps/web/Dockerfile --build-arg NEXT_PUBLIC_REALTIME_URL=… -t chor-web .` (sets `NEXT_OUTPUT=standalone`).
   - Set `DATABASE_URL` at runtime for the leaderboard API.
4. **Everything locally:** `docker compose up --build` runs Postgres, Redis, the migration, realtime and web.

### Scaling horizontally

Room state lives in the process that owns the room, because the match needs its own timers. With `REDIS_URL` set:

- room codes are reserved globally (`SET NX`)
- public lobbies are listed across all instances
- broadcasts go through the Socket.IO Redis adapter

Each instance needs a unique `INSTANCE_ID`. Your load balancer must route a room's sockets to the instance that owns it: use sticky sessions, or route on the room code. A join that reaches the wrong instance gets `ROOM_ON_OTHER_INSTANCE`.

## Known limitations

- **Registered accounts are not implemented.** The game is guest-first. Lifetime statistics and the global leaderboard are tied to the browser's guest identity (opt-out in Settings). Cross-device profiles would need an auth library such as Auth.js, which hasn't been added.
- **Partial custom scoring in the UI:** the room-settings screen edits role names, points and presets. The engine and server also accept fully custom outcome tables (`PointRule`), but there is no UI for editing them yet.
- **Horizontal scaling** needs room-affinity routing at the load balancer (see above). Rooms are not migrated between instances, and a crashed instance loses its live rooms.
- **Untested here:** Docker isn't available in this environment, so the Dockerfiles and `docker-compose.yml` haven't been built or run. What was verified: the realtime image's runtime layout and production start, plus static checks of the compose file. WebKit/Safari and real phones haven't been tested either. E2E runs on Chromium (mobile profile) and Firefox. See [docs/OPERATIONS.md](docs/OPERATIONS.md).
- **Live rooms don't survive a realtime-server restart.** Players are told the room closed, and unfinished matches are marked `ABANDONED`.
# cp
