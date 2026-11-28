#!/usr/bin/env bash
# Chor Police — PostgreSQL backup with retention.
#
#   DATABASE_URL=postgresql://user:pass@host:5432/chor_police \
#   BACKUP_DIR=/var/backups/chor-police RETAIN_DAYS=14 ./pg-backup.sh
#
# Produces custom-format dumps (pg_restore-able, compressed) named
#   chor_police-YYYYmmddTHHMMSSZ.dump  plus a .sha256 checksum.
# Cron example (daily 03:15):  15 3 * * *  /opt/chor-police/deploy/backup/pg-backup.sh >> /var/log/chor-backup.log 2>&1
# Restore: see docs/OPERATIONS.md ("Restore").
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/chor-police}"
RETAIN_DAYS="${RETAIN_DAYS:-14}"
PG_DUMP="${PG_DUMP:-pg_dump}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
out="$BACKUP_DIR/chor_police-$stamp.dump"
tmp="$out.partial"

# --no-owner/--no-acl: restorable into a differently named role (e.g. a staging copy).
"$PG_DUMP" --format=custom --compress=6 --no-owner --no-acl --file="$tmp" "$DATABASE_URL"
mv "$tmp" "$out"
chmod 600 "$out"
(cd "$BACKUP_DIR" && sha256sum "$(basename "$out")" > "$(basename "$out").sha256")

size="$(du -h "$out" | cut -f1)"
echo "$(date -u +%FT%TZ) backup ok: $out ($size)"

# Retention (only our own files).
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'chor_police-*.dump' -o -name 'chor_police-*.dump.sha256' \) \
  -mtime "+$RETAIN_DAYS" -print -delete | sed 's/^/pruned: /'
