#!/usr/bin/env bash
# Installs the newest version after CI on main is green. Data stays; a backup is made first.
set -euo pipefail
cd "$(dirname "$0")"
bash backup.sh
git pull --ff-only
sudo docker compose pull -q
sudo docker compose up -d --wait
sudo docker image prune -f
