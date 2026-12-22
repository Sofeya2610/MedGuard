#!/usr/bin/env bash
# Copies the database while the app is running and keeps the copies of the last 7 days in deploy/backups.
set -euo pipefail
cd "$(dirname "$0")"
as_root=()
[[ $EUID -eq 0 ]] || as_root=(sudo)
docker=("${as_root[@]}" docker)
mkdir -p backups
chmod 700 backups
"${docker[@]}" compose exec -T app sh -c 'rm -rf data/backups && node scripts/backup-db.mjs data/medguard.sqlite data/backups'
"${docker[@]}" compose cp app:/app/server/data/backups/. backups/
"${docker[@]}" compose exec -T app rm -rf data/backups
# cron runs as root; the server user must still be able to download the copies
"${as_root[@]}" chown -R "$(stat -c %U .)" backups
find backups -name 'medguard-*.sqlite' -mtime +7 -delete
du -h backups/medguard-*.sqlite | tail -n 1
