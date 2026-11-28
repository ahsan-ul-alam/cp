# Chor Police — Operations Runbook

For anyone deploying, running or troubleshooting the game in production. Architecture and gameplay are described in the [README](../README.md).

**Labels used in this document:**

- **verified** — the step was run in the development environment, with the result stated.
- **template** — the file is provided but could not be run there; validate it on your infrastructure.

---

## 1. Components and ports

| Component            | Default bind     | Public?                 | State                                                               |
| -------------------- | ---------------- | ----------------------- | ------------------------------------------------------------------- |
| Web (Next.js)        | `127.0.0.1:3000` | via nginx `/`           | stateless                                                           |
| Realtime (Socket.IO) | `127.0.0.1:4000` | via nginx `/socket.io/` | **live rooms in memory**                                            |
| PostgreSQL           | `:5432`          | never                   | durable: identities, matches, stats                                 |
| Redis (optional)     | `:6379`          | never                   | ephemeral: room-code registry, public lobby list, Socket.IO adapter |
| nginx                | `:80`, `:443`    | yes                     | TLS, WSS upgrade, rate limits                                       |

## 2. Environment configuration

### Realtime server (`apps/realtime-server/.env`, or systemd `EnvironmentFile`)

| Variable                                        | Required              | Notes                                                                                                                                                                                                                 |
| ----------------------------------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                      | yes (`production`)    | Enables strict validation: unsafe settings refuse to start.                                                                                                                                                           |
| `CORS_ORIGINS`                                  | **yes in production** | The exact public origin(s), comma-separated, e.g. `https://chorpolice.example.com`. `*` is rejected. Startup fails if unset.                                                                                          |
| `TRUST_PROXY`                                   | `1` behind nginx      | Rate limits then use nginx's `X-Real-IP`. **Leave it `0` without a proxy.** Otherwise clients could pick their own IP, and with a proxy but `TRUST_PROXY=0` every player looks like `127.0.0.1` and shares one limit. |
| `DATABASE_URL`                                  | recommended           | Add `?sslmode=require` for managed databases. Without it, statistics and the leaderboard are off.                                                                                                                     |
| `DATABASE_POOL_MAX`                             | no (10)               | Connections per process.                                                                                                                                                                                              |
| `REDIS_URL`                                     | multi-instance only   | `redis://` or `rediss://` URL.                                                                                                                                                                                        |
| `INSTANCE_ID`                                   | with Redis            | Must be unique per instance.                                                                                                                                                                                          |
| `MAX_CONNECTIONS_PER_IP`                        | no (40)               | Raise for large shared NATs, such as schools or campus Wi-Fi.                                                                                                                                                         |
| `LOBBY_GRACE_MS` / `TAKEOVER_MS` / `ABANDON_MS` | no                    | 30 s / 45 s / 120 s.                                                                                                                                                                                                  |
| `GAME_TIME_SCALE`                               | no (1)                | Must be 1 in production; you get a warning otherwise.                                                                                                                                                                 |

### Web app

| Variable                   | When                  | Notes                                                                                                                                                        |
| -------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_REALTIME_URL` | **build time**        | Public realtime URL, e.g. `https://chorpolice.example.com`. It is inlined into the browser bundle, so **never put secrets in any `NEXT_PUBLIC_*` variable**. |
| `DATABASE_URL`             | runtime               | Used only by `/api/leaderboard` and `/api/me/stats`, both server-side.                                                                                       |
| `DATABASE_POOL_MAX`        | runtime, optional (5) |                                                                                                                                                              |

### Secrets handling

- Real `.env` files are git-ignored. Only `*.env.example` files are tracked (**verified**: `git check-ignore`).
- The only `NEXT_PUBLIC_*` variable is `NEXT_PUBLIC_REALTIME_URL`. No client component reads server environment variables or imports the database package at runtime (**verified** by a source scan).
- Store production env files in root-owned `0600` files (`/etc/chor-police/*.env`) or your platform's secret store.
- Guest reconnect tokens are stored only as SHA-256 hashes, and the logs never contain tokens.

## 3. Deploying on a VM (nginx + systemd)

```bash
# as an admin user, once
sudo useradd --system --home /opt/chor-police --shell /usr/sbin/nologin chor
sudo mkdir -p /opt/chor-police /etc/chor-police && sudo chown chor: /opt/chor-police

# build (as chor)
git clone <repo> /opt/chor-police && cd /opt/chor-police
npm ci
NEXT_PUBLIC_REALTIME_URL=https://chorpolice.example.com npm run build

# database (once per release, BEFORE restarting services)
DATABASE_URL=... npm run db:migrate

# services
sudo cp deploy/systemd/chor-*.service /etc/systemd/system/
sudo $EDITOR /etc/chor-police/realtime.env /etc/chor-police/web.env    # see comments in the unit files
sudo chmod 600 /etc/chor-police/*.env
sudo systemctl daemon-reload && sudo systemctl enable --now chor-realtime chor-web

# nginx + TLS
sudo cp deploy/nginx/chor-police.conf /etc/nginx/sites-available/chor-police
sudo sed -i 's/chorpolice.example.com/YOUR.DOMAIN/g' /etc/nginx/sites-available/chor-police
sudo ln -s /etc/nginx/sites-available/chor-police /etc/nginx/sites-enabled/
# first certificate: temporarily comment out the 443 server block, then
sudo certbot certonly --webroot -w /var/www/certbot -d YOUR.DOMAIN
sudo nginx -t && sudo systemctl reload nginx
```

**Verification status:**

- `deploy/nginx/chor-police.conf` is **verified** on nginx 1.28.3. Using a self-signed certificate on localhost, the following worked:
  - `nginx -t`, the HTTP→HTTPS redirect, ACME passthrough, and the security headers
  - TLS 1.1 rejected, TLS 1.2 and 1.3 accepted
  - the `/api` limit returning 429 after its burst, and `/healthz` hidden
  - a complete four-player Socket.IO round over **WSS through the proxy**, with no role leakage, plus the long-polling fallback
  - foreign origins rejected, and the per-IP cap holding even with spoofed `X-Real-IP` / `X-Forwarded-For` headers
- The systemd units passed `systemd-analyze verify`, but they are a **template**: they have not been run as services.

**CSP:** the config sends `Content-Security-Policy-Report-Only`. After a day without CSP errors in the browser console, rename the header to `Content-Security-Policy`.

## 4. Deploying with Docker Compose (template)

```bash
cp .env.example .env      # set POSTGRES_PASSWORD (openssl rand -hex 24), PUBLIC_ORIGIN, PUBLIC_REALTIME_URL, TRUST_PROXY=1
docker compose up --build -d
docker compose ps         # migrate must exit 0; realtime and web healthy
```

App ports are bound to `127.0.0.1`. Put nginx (section 3) in front of them. Postgres and Redis are not published.

> **Not verified:** Docker isn't available in the development environment, so the Dockerfiles and `docker-compose.yml` have not been built or run. What was checked: the compose YAML parses, its anchors resolve, every `${VAR}` is documented in `.env.example`, there are no literal credentials, and every build-context path exists. Do a full `docker compose up --build` on a staging host before production.

## 5. Releases, migrations and rollback

**Release order:**

1. Back up the database (section 6).
2. Run `npm run db:migrate`.
3. Restart realtime, then web.

Migrations are forward-only and are written to be **additive**: new tables, columns that are nullable or have defaults, and indexes. That means the previous app version keeps working against the newer schema.

**Restart impact:** restarting the realtime server ends live rooms. On a graceful `SIGTERM` (the default for systemd and Docker):

- every player gets `room:closed` and sees "This room has closed… start or join a new room"
- unfinished matches are marked `ABANDONED`
- queued database writes are flushed

After a crash, clients get the same message when their automatic reconnect fails, and an hourly sweep marks matches still `IN_PROGRESS` after 12 hours as `ABANDONED` (**verified** in tests). Deploy during quiet hours. Nobody loses a finished match.

**Rolling back the application:**

- Check out the previous tag or image and restart both services.
- `NEXT_PUBLIC_REALTIME_URL` is baked in at build time, so rebuild the web app if it changed.

**Rolling back the database:**

- Prefer leaving additive migrations in place; the old code ignores the new columns.
- Restore from backup only for a destructive incident. Restoring loses everything written since the backup.
- Never edit `_prisma_migrations` by hand.

## 6. Backup and restore

`deploy/backup/pg-backup.sh` takes a compressed custom-format dump, writes a SHA-256 checksum, and prunes old dumps.

```bash
# daily at 03:15 UTC, keep 14 days (crontab of a user that can read the DB URL)
15 3 * * *  DATABASE_URL=... BACKUP_DIR=/var/backups/chor-police RETAIN_DAYS=14 /opt/chor-police/deploy/backup/pg-backup.sh >> /var/log/chor-backup.log 2>&1
```

Copy `BACKUP_DIR` off the host (object storage) on its own schedule. Backups on the same disk are not disaster recovery.

**Restore** (into a new database first, then switch over):

```bash
cd /var/backups/chor-police && sha256sum -c chor_police-<stamp>.dump.sha256
createdb chor_police_restored
pg_restore --no-owner --no-acl --exit-on-error -d postgresql://…/chor_police_restored chor_police-<stamp>.dump
# smoke-check counts, then point DATABASE_URL at it and restart realtime + web
```

**Verified:** I dumped the dev database with the script, checked the checksum, restored it with the commands above into a fresh database, and the row counts matched exactly (matches, rounds, guests, migrations). The 14-day retention removed an older file.

Redis needs **no backup**. Its keys expire on their own within 5 minutes and are rebuilt by the running instances.

## 7. Monitoring

| Endpoint                     | Where             | Use                                                                                                                       |
| ---------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `GET 127.0.0.1:4000/healthz` | realtime, private | Liveness, with `uptimeSec`, `rooms`, `activeMatches`, `sockets`, `rssMb`, and whether the DB and Redis are configured.    |
| `GET 127.0.0.1:4000/readyz`  | realtime, private | Returns 200 only if Postgres answers `SELECT 1` and Redis answers `PING`, otherwise 503. Point load-balancer checks here. |
| `GET /api/health`            | web               | Web liveness.                                                                                                             |

nginx deliberately returns 404 for `/healthz` and `/readyz` on the public site.

**Logs:**

- The realtime server writes one JSON object per line (`t`, `lvl`, `msg`, `instance`, …) to stdout/stderr. With systemd, read them with `journalctl -u chor-realtime -o cat | jq`.
- Useful messages: `room created`, `match started`, `match completed`, `room closed` (with `reason`), `host transferred`, `db write failed`, `redis error`, `registry heartbeat failed`, `config warning`.

**Suggested alerts:**

- `/readyz` fails for 2 minutes or more.
- `db write failed` or `redis error` more than 5 times in 5 minutes.
- `rssMb` keeps growing across days.
- 5xx rate on nginx above 1%.
- `429` responses from nginx spike (this is either abuse or limits set too low for a school NAT).
- The backup log has no `backup ok` line in 26 hours.

## 8. Scaling notes

- One realtime instance handles all rooms it creates. To scale out:
  - set `REDIS_URL` and a unique `INSTANCE_ID` on each instance
  - route every socket of a room to the same instance (sticky by client IP, `hash $remote_addr consistent;`)
- **Known limitation:** joining a room that lives on another instance returns `ROOM_ON_OTHER_INSTANCE`. Rooms are not migrated between instances.
- Registry keys expire after 300 seconds and are refreshed every 60 seconds by the owner. After a crash, codes and public listings clear themselves within 5 minutes (**verified** against real Redis).

## 9. Troubleshooting

| Symptom                                                                                     | Likely cause and fix                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The realtime server exits at start with "CORS_ORIGINS must be set explicitly in production" | Set `CORS_ORIGINS` to the exact public origin (scheme + host, no path, no trailing slash).                                                                                                  |
| The browser console shows WebSocket 403 / "origin not allowed"                              | The page origin isn't in `CORS_ORIGINS`. `www.` versus the bare domain counts as a different origin.                                                                                        |
| WebSocket falls back to polling, or disconnects every ~60 s                                 | The proxy isn't passing `Upgrade`/`Connection`, or `proxy_read_timeout` is under 45 s. Use `deploy/nginx/chor-police.conf`.                                                                 |
| Many players at one school can't connect ("too many connections")                           | They share a NAT IP. Raise `MAX_CONNECTIONS_PER_IP`, and check `TRUST_PROXY=1` behind nginx.                                                                                                |
| Everyone shares a single rate limit                                                         | You're behind a proxy with `TRUST_PROXY=0`. Set it to `1`, and only with nginx in front.                                                                                                    |
| "This room has closed…" after a deploy                                                      | Expected: live rooms don't survive a realtime restart. See section 5.                                                                                                                       |
| Join says "That room is on another server"                                                  | Multi-instance setup without room affinity. See section 8.                                                                                                                                  |
| Leaderboard says "unavailable"                                                              | `DATABASE_URL` isn't set on the **web** service, or the database is down (`/readyz`).                                                                                                       |
| `prisma migrate deploy` errors with `P3009`                                                 | A previous migration failed part-way. Fix the cause, then run `npx prisma migrate resolve --applied/--rolled-back <name>` in `packages/database`. Restore a backup if data is inconsistent. |
| 3D desk is blank or the game falls back to the 2D table                                     | WebGL is unavailable or the context was lost. The game stays playable in 2D. Players can force "2D" in Settings.                                                                            |
| No sound                                                                                    | Browsers block audio until the first tap or click. Check the mute button on the game screen and the volumes in Settings.                                                                    |
| Build fails: the realtime URL points at the wrong host                                      | `NEXT_PUBLIC_REALTIME_URL` is read at **build** time. Rebuild the web app after changing it.                                                                                                |
