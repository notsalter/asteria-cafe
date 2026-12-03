#!/usr/bin/env bash
# Serve the Laravel Rust runtime on the local machine — the documented default
# runtime since the cutover. PHP remains available as the rollback path; see
# docs/RUST-RUNTIME.md.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="$ROOT/.local"
ENV_FILE="$LOCAL_DIR/rust.env"
BINARY="$LOCAL_DIR/rust-target/debug/asteria-cafe-rust"
PORT="${PORT:-8080}"
IMAGE='rust:1.99-slim@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7'

usage() {
  cat <<'USAGE'
Usage: scripts/rust-serve.sh [--prepare]

Serves the Rust runtime at http://127.0.0.1:$PORT (default 8080) against the
local MySQL stack started by scripts/rust-db.sh.

Build the binary first with scripts/rust-check.sh check, then migrate and seed
the database once with scripts/rust-serve.sh --prepare.
USAGE
}

fail() { printf '%s\n' "$1" >&2; exit 1; }

[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "Run scripts/rust-db.sh up first (missing $ENV_FILE)."
[[ "$(stat -c '%a' -- "$ENV_FILE")" == 600 ]] || fail 'The private environment file must be mode 0600.'
[[ -f "$BINARY" && ! -L "$BINARY" ]] || fail 'Build the binary first: scripts/rust-check.sh check'
command -v docker >/dev/null 2>&1 || fail 'Docker is required to serve the runtime.'

prepare=0
case "${1:-}" in
  --prepare) prepare=1 ;;
  --help|-h) usage; exit 0 ;;
  "") ;;
  *) usage >&2; exit 2 ;;
esac

run_container() {
  local app_env="${APP_ENV_OVERRIDE:-production}"
  docker run --rm --pull=missing \
    --network=host \
    --cpus=2 --memory=2g --pids-limit=128 \
    --cap-drop=ALL --security-opt=no-new-privileges \
    --read-only --tmpfs /tmp:rw,nosuid,nodev,size=64m \
    --user "$(id -u):$(id -g)" \
    --env HOME=/tmp/home \
    --env-file "$ENV_FILE" \
    --env APP_ENV="$app_env" \
    --env APP_DEBUG=false \
    --env APP_BASE_PATH=/workspace \
    --env APP_URL="http://127.0.0.1:$PORT" \
    --env SERVER_HOST=127.0.0.1 \
    --env SERVER_PORT="$PORT" \
    --mount "type=bind,source=$ROOT/public,target=/workspace/public,readonly" \
    --mount "type=bind,source=$ROOT/data/menu.json,target=/workspace/data/menu.json,readonly" \
    --mount "type=bind,source=$BINARY,target=/workspace/bin/asteria-cafe-rust,readonly" \
    --workdir /workspace \
    "$IMAGE" /workspace/bin/asteria-cafe-rust "$@"
}

if [[ "$prepare" == 1 ]]; then
  APP_ENV_OVERRIDE=local run_container migrate
  APP_ENV_OVERRIDE=local run_container db:seed
  printf 'Migrated and seeded the local database.\n'
  exit 0
fi

printf 'Serving the Rust runtime at http://127.0.0.1:%s (Ctrl+C stops it).\n' "$PORT"
run_container
