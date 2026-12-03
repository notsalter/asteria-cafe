#!/usr/bin/env bash
# Serve the Laravel Rust runtime — the repository's runtime since the cutover.
# See docs/RUST-RUNTIME.md for the runtime contract.
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="$ROOT/.local"
ENV_FILE="$LOCAL_DIR/rust.env"
BINARY="$LOCAL_DIR/rust-target/debug/asteria-cafe-rust"
PORT="${PORT:-8080}"
IMAGE='rust:1.99-slim@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7'

usage() {
  printf '%s\n' "Usage: scripts/rust-serve.sh [--prepare | --admin <username> [--password-file <file>]]" \
    "" \
    "Serves the Rust runtime at http://127.0.0.1:${PORT} against the local MySQL" \
    "stack started by scripts/rust-db.sh." \
    "" \
    "Build the binary first with scripts/rust-check.sh check, then migrate and" \
    "seed the database once with scripts/rust-serve.sh --prepare." \
    "Create or reset an administrator with scripts/rust-serve.sh --admin <username>;" \
    "the password prompt runs inside the container so no credential enters this shell."
}

fail() { printf '%s\n' "$1" >&2; exit 1; }

# Parse arguments before touching the environment so --help always works.
prepare=0
admin_user=""
password_file=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --prepare) prepare=1; shift ;;
    --admin)
      admin_user="${2:-}"
      [[ -n "$admin_user" && "$admin_user" != -* ]] || { usage >&2; exit 2; }
      shift 2
      ;;
    --admin=*)
      admin_user="${1#*=}"
      [[ -n "$admin_user" && "$admin_user" != -* ]] || { usage >&2; exit 2; }
      shift
      ;;
    --password-file)
      password_file="${2:-}"
      [[ -n "$password_file" && "$password_file" != -* ]] || { usage >&2; exit 2; }
      shift 2
      ;;
    --password-file=*)
      password_file="${1#*=}"
      [[ -n "$password_file" && "$password_file" != -* ]] || { usage >&2; exit 2; }
      shift
      ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ -z "$password_file" || -n "$admin_user" ]] || { printf '%s\n' '--password-file needs --admin <username>.' >&2; exit 2; }
[[ "$prepare" != 1 || ( -z "$admin_user" && -z "$password_file" ) ]] || { printf '%s\n' '--prepare cannot be combined with --admin.' >&2; exit 2; }

[[ -f "$ENV_FILE" && ! -L "$ENV_FILE" ]] || fail "Run scripts/rust-db.sh up first (missing $ENV_FILE)."
[[ "$(stat -c '%a' -- "$ENV_FILE")" == 600 ]] || fail 'The private environment file must be mode 0600.'

# Validate the file before a Docker parser sees it. A malformed line makes the
# Docker client echo that line, which would print a credential; anything that is
# not a plain ASCII `KEY=value` line gets a fixed message that repeats nothing.
if grep -qEv '^([A-Za-z_][A-Za-z0-9_]*=[^[:cntrl:]]*|#.*)?$' "$ENV_FILE"; then
  fail 'The private environment file is malformed; regenerate it with scripts/rust-db.sh up.'
fi
if LC_ALL=C grep -q '[^ -~[:space:]]' "$ENV_FILE"; then
  fail 'The private environment file must be ASCII; regenerate it with scripts/rust-db.sh up.'
fi
grep -q '^DATABASE_URL=' "$ENV_FILE" || fail 'The private environment file has no DATABASE_URL; regenerate it with scripts/rust-db.sh up.'

# Docker's kvfile reader rejects an over-long line with an error that names the
# file, and it is the client that parses it; keep every line short so this guard
# decides, not the Docker parser.
if ! awk 'length($0) > 4096 { exit 1 }' "$ENV_FILE"; then
  fail 'The private environment file has an over-long line; regenerate it with scripts/rust-db.sh up.'
fi
if [[ "$(wc -c <"$ENV_FILE")" -gt 65536 ]]; then
  fail 'The private environment file is too large; regenerate it with scripts/rust-db.sh up.'
fi

[[ -f "$BINARY" && ! -L "$BINARY" ]] || fail 'Build the binary first: scripts/rust-check.sh check'
command -v docker >/dev/null 2>&1 || fail 'Docker is required to serve the runtime.'

# Optional extra read-only mounts, used by --admin --password-file.
EXTRA_MOUNTS=()

run_container() {
  local app_env="${APP_ENV_OVERRIDE:-production}"
  # --network=host is required: MySQL listens on loopback only (127.0.0.1:13370).
  # --env-file values are visible to the Docker daemon and in `docker inspect`.
  docker run --rm --pull=missing ${DOCKER_TTY:-} \
    --network=host \
    --cpus=2 --memory=2g --memory-swap=2g --pids-limit=128 \
    --cap-drop=ALL --security-opt=no-new-privileges \
    --read-only --tmpfs /tmp:rw,nosuid,nodev,noexec,size=64m \
    --user "$(id -u):$(id -g)" \
    --env HOME=/tmp/home \
    --env-file "$ENV_FILE" \
    --env APP_ENV="$app_env" \
    --env APP_DEBUG=false \
    --env APP_BASE_PATH=/workspace \
    --env APP_URL="${APP_URL_OVERRIDE:-http://127.0.0.1:$PORT}" \
    --env SERVER_HOST=127.0.0.1 \
    --env SERVER_PORT="$PORT" \
    --mount "type=bind,source=$ROOT/public,target=/workspace/public,readonly" \
    --mount "type=bind,source=$ROOT/data/menu.json,target=/workspace/data/menu.json,readonly" \
    --mount "type=bind,source=$BINARY,target=/workspace/bin/asteria-cafe-rust,readonly" \
    "${EXTRA_MOUNTS[@]}" \
    --workdir /workspace \
    "$IMAGE" /workspace/bin/asteria-cafe-rust "$@"
}

if [[ -n "$admin_user" ]]; then
  if [[ -n "$password_file" ]]; then
    # Scripted provisioning: mount only that file, read-only, inside /run/admin.
    [[ -f "$password_file" && ! -L "$password_file" ]] || fail 'The password file must be a regular file.'
    password_file="$(realpath -- "$password_file")"
    [[ "$(stat -c '%a' -- "$password_file")" == 600 ]] || fail 'The password file must be mode 0600.'
    EXTRA_MOUNTS=('--mount' "type=bind,source=$password_file,target=/run/admin/password,readonly")
    APP_ENV_OVERRIDE=local run_container admin:create "$admin_user" --password-file /run/admin/password
  else
    # The prompt needs a terminal; the database URL still arrives by --env-file.
    DOCKER_TTY='-it'
    APP_ENV_OVERRIDE=local run_container admin:create "$admin_user"
  fi
  exit 0
fi

if [[ "$prepare" == 1 ]]; then
  APP_ENV_OVERRIDE=local run_container migrate
  APP_ENV_OVERRIDE=local run_container db:seed
  printf 'Migrated and seeded the local database.\n'
  exit 0
fi

printf 'Serving the Rust runtime at http://127.0.0.1:%s (Ctrl+C stops it).\n' "$PORT"
run_container
