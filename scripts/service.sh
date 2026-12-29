#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
unset DOCKER_HOST DOCKER_CONTEXT
if [ "$(uname -s)" = Darwin ]; then
  exec /usr/bin/sandbox-exec -D "DOCKER=$HOME/.docker" -D "COLIMA=$HOME/.colima" -D "STATE=$root/.local/terraform/stacks" -f "$root/scripts/services.sb" "$@"
fi
exec "$@"
