#!/bin/sh
# Restore prerequisites only in the existing DeployForge profile. No global Docker changes.
set -eu
colima status deployforge >/dev/null 2>&1 || colima start deployforge --activate=false
ensure_service() {
  if ! docker --context colima-deployforge ps --filter "name=^deployforge-$1-1$" --format '{{.Names}}' | grep -qx "deployforge-$1-1"; then
    docker-compose --context colima-deployforge -p deployforge --profile monitoring up --no-recreate -d "$1"
  fi
}
if [ -f .local/db/PG_VERSION ]; then
  if ! pg_ctl -D .local/db status >/dev/null; then
    pg_ctl -D .local/db -l .local/db.log -o "-p 55432 -h 127.0.0.1 -k $PWD/.local" start
  fi
else
  ensure_service db
fi
ensure_service redis
ensure_service prometheus
