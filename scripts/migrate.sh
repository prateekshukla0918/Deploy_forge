#!/bin/sh
set -eu
# The original engine migration sorts ahead of init. Stage the unchanged
# initial migration first so existing names and checksums remain valid.
base=apps/api/prisma
stage=$(mktemp -d "${TMPDIR:-/tmp}/deployforge-schema.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/migrations"
cp "$base/schema.prisma" "$stage/"
cp -R "$base/migrations/20261225_init" "$base/migrations/migration_lock.toml" "$stage/migrations/"
prisma migrate deploy --schema "$stage/schema.prisma"
prisma migrate deploy --schema "$base/schema.prisma"
