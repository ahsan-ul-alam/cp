# Admin Control Center

Operator documentation for the Chor Police admin panel at `/admin`: provisioning, configuration,
deployment, the security model, how every metric is calculated, and known limitations.

> **Integration status.** The web app, admin API, database layer, UI, telemetry and tests are
> complete. The **realtime-server side** (the `/admin` Socket.IO namespace, the internal admin HTTP
> API, presence/session tracking and room-lifecycle hooks) is **not yet implemented**. It was paused
> to avoid conflicting with concurrent work on `apps/realtime-server`. Until it lands, live counters
> show “—” (unknown), the Live rooms page is empty, room closure returns *realtime unavailable*, and
> player-session metrics (active / returning players, DAU/WAU/MAU, session durations, concurrency)
> stay at zero because nothing writes `PlayerSession` / `PresenceSample` yet. The contract it must
> implement is in [Realtime contract](#realtime-contract-pending).

---

## 1. Provisioning admins

There is no public registration. Accounts are created only by:

1. **The CLI**, which is how you create the first Super Admin:

   ```bash
   # DATABASE_URL from packages/database/.env (or the environment)
   npm run admin -w @chor-police/database -- create --email ops@example.com --name "Ops" --role SUPER_ADMIN
   # → prompts for the password (hidden), or reads ADMIN_PASSWORD / stdin
   ```

   | Command | Purpose |
   | --- | --- |
   | `create --email --name --role` | New account (`SUPER_ADMIN`, `ADMIN`, `MODERATOR`, `ANALYST`) |
   | `list` | Accounts, roles, status, MFA, lockout |
   | `set-role --email --role` | Change role (revokes the account's sessions) |
   | `disable` / `enable --email` | Block / unblock an account (disable revokes sessions) |
   | `reset-password --email` | New password (revokes sessions) |
   | `reset-mfa --email` | Lost authenticator: removes MFA (revokes sessions) |
   | `unlock --email` | Clear the failed-login lockout |
   | `revoke-sessions --email` | Sign the account out everywhere |

   Passwords are never accepted as command-line arguments. Every command writes an audit entry as
   `cli:<os-user>`.

2. **A Super Admin in the UI** (*Admin accounts*). Initial passwords should be shared out of band;
   ask new admins to change them and turn on MFA.

Password policy: at least 12 characters and three of lower-case / upper-case / digits / symbols.

## 2. Roles

| Capability | Analyst | Moderator | Admin | Super Admin |
| --- | :-: | :-: | :-: | :-: |
| Overview, analytics, leaderboard analytics, live rooms, players, system health | ✓ | ✓ | ✓ | ✓ |
| Error details | | ✓ | ✓ | ✓ |
| Suspend / restore a guest, revoke a guest's sessions | | ✓ | ✓ | ✓ |
| Close a room **with no connected human** | | ✓ | ✓ | ✓ |
| Close any room · disable a guest · lift a disable | | | ✓ | ✓ |
| Audit log | | | ✓ | ✓ |
| Manage admin accounts | | | | ✓ |

The matrix lives in `packages/shared/src/admin.ts` and is enforced in every API route
(`apps/web/lib/admin/guard.ts`) and, once integrated, in every socket subscription. Hiding UI is
cosmetic only. Admins cannot change their own role or status, and the last active Super Admin cannot
be demoted or disabled.

## 3. Configuration

### Web app (`apps/web`)

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL (the admin panel needs the database) |
| `ADMIN_SESSION_SECRET` | **production** | ≥32 random chars. Signs CSRF tokens. A per-process random value is used in development. |
| `ADMIN_INTERNAL_SECRET` | for live monitoring | ≥32 random chars, **same value on every realtime instance**. Sub-keys sign admin socket tickets and authenticate server→server calls. |
| `REALTIME_INTERNAL_URLS` | for live monitoring | Comma-separated base URLs of **every** realtime instance, reachable from the web servers (private network). Default in development: `http://127.0.0.1:4000`. |
| `ADMIN_ENCRYPTION_KEY` | for MFA | ≥32 random chars. Encrypts TOTP secrets at rest (AES-256-GCM). Without it MFA cannot be enabled. **Rotating it invalidates enrolled MFA** (use `reset-mfa`). |
| `ADMIN_TIMEZONE` | no | IANA zone for dashboard dates. Default `Asia/Dhaka`. |
| `ADMIN_COOKIE_SECURE` | no | `1`/`0` to force the cookie `Secure` flag (default: on in production, giving the `__Host-cp_admin` cookie). |
| `TRUST_PROXY` | no | `1` only behind a trusted reverse proxy: rate limits and audit IPs then use `X-Real-IP` / the last `X-Forwarded-For` hop. |

Generate secrets with `openssl rand -base64 48`.

### Realtime server

`ADMIN_INTERNAL_SECRET` (same value as the web app) plus retention settings (see §6). These take
effect once the realtime integration lands.

## 4. Deployment

1. **Migrate** once per release: `npm run db:migrate` (applies `20261128104056_admin_analytics`).
   The migration is additive only: new tables, enums and indexes, plus nullable/defaulted columns.
   It also installs a trigger that makes `AdminAuditLog` append-only.
2. Set the variables above on the web app (and `ADMIN_INTERNAL_SECRET` on realtime).
3. Create the first Super Admin with the CLI.
4. Network:
   - `/internal/admin/*` on the realtime instances must be reachable **only** from the web servers.
     Block it at the proxy or load balancer.
   - Browsers connect to the realtime `/admin` Socket.IO namespace on the public realtime URL (same
     origin rules as the game).
5. Recommended at the proxy: rate-limit `/api/admin/auth/*` and `/api/analytics/events`, and
   optionally restrict `/admin` and `/api/admin` to staff networks or VPN.
6. Back up PostgreSQL. The audit log cannot be deleted from the application.

## 5. Security model

- **Sessions**: a 256-bit random token in an `HttpOnly`, `SameSite=Strict`, `Secure` (production)
  cookie; only its SHA-256 is stored. Absolute expiry is 12 h and idle expiry 30 min. Sessions are
  revoked by logout, password change, role change or disable.
- **CSRF**: every state-changing request needs the `x-csrf-token` header (an HMAC of the session
  token, returned by `/api/admin/auth/me`) **and** a same-origin `Origin` / `Sec-Fetch-Site`.
- **Login**: scrypt (N=2¹⁵, r=8, p=1) password hashes. Unknown e-mails are verified against a dummy
  hash, so timing doesn't reveal which e-mails exist. Errors are generic. There is a per-address rate
  limit (10 burst, then 1 per 6 s, per web process) and a database-backed lockout (5 failures → 15
  min, shared across instances). Optional **TOTP MFA** (RFC 6238) with replay protection.
- **Audit log**: sign-ins (success, failure, rate-limited, locked), MFA, every denied request, and
  every moderation, room, account and MFA change, with a masked IP (IPv4 /24, IPv6 /48). Keys that
  look like secrets are stripped. A database trigger rejects `UPDATE`/`DELETE`.
- **Disruptive actions** require a reason and a typed confirmation. The server re-checks both, and
  the permission.
- **No secret game data**: admin room snapshots are built field by field. They contain no role
  assignment (even revealed ones), no unrevealed guess, no reconnect token. The database only ever
  holds roles for resolved rounds (an existing design property). The player pages show historical
  role tallies only.
- **No silent manipulation**: there is no endpoint to change roles, guesses, results or scores.
  Moderation only controls whether an identity may connect; a player removed mid-match is replaced
  by a bot exactly as on a disconnect, and closing a room records the match as `ABANDONED` with a
  reason.
- **Privacy**: guest identities are pseudonymous. The panel never shows reconnect tokens or their
  hashes, and stores no IP addresses for players.

## 6. Data model & retention

New tables: `AdminAccount`, `AdminSession`, `AdminAuditLog`, `ModerationAction`, `PlayerSession`,
`PresenceSample`, `AnalyticsEvent`, `OfflineMatch`, `SystemErrorLog`. Existing tables gained
`GuestIdentity.status/statusReason/statusChangedAt/suspendedUntil`, `GameRoom.closeReason` and
`GameMatch.endReason`. Room rows will be written at room creation once the realtime integration
lands (today they are still written per match).

`runMaintenance()` (`packages/database/src/activity.ts`) applies retention in 5,000-row batches. It
only touches detailed tables. Matches, rounds, statistics, offline match summaries and the audit log
are never deleted. `0` means keep forever.

| Table | Default | Note |
| --- | --- | --- |
| `AnalyticsEvent` | 90 days | Dedup ledger; telemetry older than 14 days is rejected anyway |
| `PlayerSession` | 400 days | Needed for DAU/WAU/MAU and retention cohorts |
| `PresenceSample` | 120 days | Concurrency history |
| `SystemErrorLog` | 30 days | |
| `AdminSession` | 30 days after expiry | |

It also closes sessions orphaned by a crashed instance (no heartbeat for 20 min), ending them at
their last heartbeat. Crash-leftover `IN_PROGRESS` matches are handled by the realtime server's
existing hourly stale-match sweep.

## 7. Metric definitions

All timestamps are stored in UTC. Periods are calendar days in `ADMIN_TIMEZONE`, converted to UTC
instants for indexed range queries (DST-safe). The same definitions appear on the KPI cards.

| Metric | Definition |
| --- | --- |
| **Unique guest identities** | All `GuestIdentity` rows. Pseudonymous: one person can hold several (devices, cleared storage). |
| **Registered users** | Not implemented. Shown as *Not available*, never 0. |
| **Online players** (live) | Distinct guest ids with ≥1 live game socket, de-duplicated across instances. Several tabs count once. |
| **Active socket connections** (live) | Game Socket.IO connections. Never used as a player count. |
| **Active rooms** (live) | Open rooms on all instances (lobby, in game, final results). |
| **Players in matches** (live) | Distinct human guests seated in a room with a match in progress. |
| **Games played (period)** | Matches *started* in the period: online (server-observed) + bots + local (telemetry). |
| **Completed / abandoned** | Of the matches started in the period, the ones that reached final results / ended early (all humans gone, admin close, shutdown, stale). Status as of now. |
| **Rounds played** | Online rounds resolved in the period, plus rounds reported by telemetry for offline matches started in the period. |
| **Active players** | Guest ids with a `PlayerSession` overlapping the period. |
| **New players** | Guest identities created in the period. |
| **Returning players** | Active in the period and created before it. |
| **DAU / WAU / MAU** | Active players in the 1 / 7 / 30 days ending at the end of the period (or now). |
| **Average match duration** | Mean start → final results of completed matches (online), or reported duration (offline). |
| **Matches per player** | Human seats in online matches ÷ distinct human participants (period). |
| **Rounds per match** | Mean resolved rounds of completed matches. |
| **Average concurrent players** | Mean of per-minute `PresenceSample` totals (summed across instances). Unsampled minutes, when no instance was running, are excluded. |
| **Retention D1/D7/D30** | Cohort = identities first seen in the period. Retained on day N = a session in the 24 h window starting N days after their first local day. Members whose window hasn't ended are excluded. |
| **Mode popularity** | Share of matches started per mode. |

**Populations are never mixed.** *Guest identities* are online players. *Offline browsers* are
random analytics ids from bot/local telemetry, not linked to guest identities. *Local participants*
are counted as seats per match and never identified. *Bots* are never counted as players: online
bot takeovers keep the human seat record, and offline bot seats are reported separately.

### Bot and local telemetry

The browser-only modes report `match_started` / `match_completed` / `match_abandoned` with mode,
round counts, duration, human/bot seat counts and bot difficulty. They send **no** names, avatars,
roles, guesses, scores or guest identity; the schema is `.strict()` and rejects anything extra.
Events are buffered in `localStorage` (up to 200), deduplicated server-side by event id, and
delivered when the browser is online. Do-Not-Track and Global Privacy Control disable telemetry.

**Undercounting is expected** from blocked requests, DNT/GPC, offline play that never reconnects,
cleared storage, and tabs closed before an end event is delivered. Those matches remain
*in progress / unreported*.

## 8. Live monitoring (once integrated)

Admin browsers get a single-use, 60-second signed ticket from `POST /api/admin/auth/socket-ticket`,
then connect to the realtime `/admin` namespace. The server verifies the ticket, re-checks the admin
session in PostgreSQL (and re-validates it periodically), and applies RBAC to each `admin:subscribe`
topic (`overview`, `rooms`, `room:<CODE>`, `players`, `errors`). Events form a separate, sanitized
stream: `admin:overview-updated`, `admin:room-created`, `admin:room-updated`, `admin:room-closed`,
`admin:room-activity`, `admin:player-online`, `admin:player-offline`, `admin:match-completed`,
`admin:error`, `admin:session-ended`. Private gameplay events are never forwarded. If the socket is
unavailable, the UI falls back to polling the REST API.

## Realtime contract (pending)

Types: `packages/shared/src/admin.ts`. Client: `apps/web/lib/admin/realtime.ts`. Every route
requires `Authorization: Bearer <internalApiToken(ADMIN_INTERNAL_SECRET)>`.

| Route | Response |
| --- | --- |
| `GET /internal/admin/overview` | `InternalInstanceOverview` (includes guest ids for cross-instance de-duplication; stripped by the web app) |
| `GET /internal/admin/rooms` | `{ rooms: AdminRoomSnapshot[] }` |
| `GET /internal/admin/rooms/:code` | `AdminRoomDetail` or 404 |
| `POST /internal/admin/rooms/:code/close` `{reason, onlyIfAbandoned, actor}` | `{closed: true}` · 404 · 409 (has connected humans and `onlyIfAbandoned`) |
| `POST /internal/admin/guests/:id/moderation` `{status, suspendedUntil, disconnect, tokenRevoked}` | `{socketsClosed}`: updates the identity cache, drops sockets, rejects future handshakes for non-active identities |
| `GET /internal/admin/errors` | `{ errors: AdminErrorEntry[] }` |

The realtime server must also write `PlayerSession` (start, end, 5-min heartbeat, 60 s reconnect
grace), write per-minute `PresenceSample`s, call `recordRoomOpened`/`recordRoomClosed`, pass
`roomId` to `recordMatchStart` and a reason to `markMatchAbandoned`, record errors with
`recordSystemError`, and run `runMaintenance` hourly. All of this must be off the gameplay path:
fire-and-forget, queued, failures logged.

## 9. Testing

```bash
npm test                                   # unit tests (security, ranges, RBAC, telemetry schema, game)
TEST_DATABASE_URL=postgresql://… npm test  # + analytics accuracy & admin API integration tests
npm run build -w @chor-police/web
TEST_DATABASE_URL=postgresql://… npx playwright test -c playwright.admin.config.ts   # admin E2E
```

## 10. Known limitations

- Realtime integration pending (see the top of this document).
- Guest identities are pseudonymous. A suspended or disabled person can get a new identity by
  clearing browser storage. Stronger bans would need registered accounts.
- Login rate limiting is per web process; the account lockout is the cross-instance guard. Add a
  proxy rate limit in multi-instance deployments.
- Web API failure counters and latency are per web process and reset on restart.
- Offline (bot/local) metrics depend on telemetry and undercount by design.
- The player search uses `ILIKE '%…%'` on nicknames. At very large scale, add a `pg_trgm` index.
