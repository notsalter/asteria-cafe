#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
LOCAL_DIR="$ROOT/.local"
TARGET_DIR="$LOCAL_DIR/rust-target"
CARGO_CACHE="$LOCAL_DIR/rust-cargo"
RUSTUP_CACHE="$LOCAL_DIR/rust-rustup"
RUST_IMAGE='rust:1.99-slim@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7'
MYSQL_IMAGE='mysql:8.4@sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00'
PYTHON_IMAGE='python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604'
SMOKE_STAGE=''

usage() {
  cat <<'HELP'
Usage: scripts/rust-check.sh check
       scripts/rust-check.sh smoke PRIVATE_ENV_FILE

check  Run format, tests, clippy, and build in the pinned restricted Rust container.
smoke  Run the process-level health/menu test in a pinned Debian 13 Python container
       against the exact private environment file supplied (for example .local/rust.env).
HELP
}

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

reject_symlink() {
  local path
  for path in "$@"; do
    [[ ! -L "$path" ]] || fail "Refusing symlinked Rust runtime path: $path"
  done
}

prepare_state() {
  reject_symlink "$LOCAL_DIR" "$TARGET_DIR" "$CARGO_CACHE" "$RUSTUP_CACHE"
  if [[ -e "$LOCAL_DIR" && ! -d "$LOCAL_DIR" ]]; then
    fail 'The private .local path is not a directory.'
  fi
  mkdir -p -- "$TARGET_DIR" "$CARGO_CACHE" "$RUSTUP_CACHE"
  chmod 700 -- "$LOCAL_DIR" "$TARGET_DIR" "$CARGO_CACHE" "$RUSTUP_CACHE"
}

check() {
  command -v docker >/dev/null 2>&1 || fail 'Docker is required to run Rust checks.'
  prepare_state

  local uid gid
  uid="$(id -u)"
  gid="$(id -g)"

  docker run --rm --pull=missing \
    --network=bridge \
    --cpus=2 --memory=6g --pids-limit=256 \
    --cap-drop=ALL --security-opt=no-new-privileges \
    --read-only --tmpfs /tmp:rw,nosuid,nodev,size=1g \
    --user "$uid:$gid" \
    --env CARGO_HOME=/cache/cargo \
    --env RUSTUP_HOME=/cache/rustup \
    --env RUSTUP_TOOLCHAIN=1.99.1 \
    --env CARGO_BUILD_JOBS=2 \
    --env CARGO_TARGET_DIR=/workspace/rust-target \
    --env HOME=/tmp/home \
    --mount "type=bind,source=$ROOT/rust,target=/workspace/rust,readonly" \
    --mount "type=bind,source=$TARGET_DIR,target=/workspace/rust-target" \
    --mount "type=bind,source=$ROOT/data/menu.json,target=/workspace/data/menu.json,readonly" \
    --mount "type=bind,source=$CARGO_CACHE,target=/cache/cargo" \
    --mount "type=bind,source=$RUSTUP_CACHE,target=/cache/rustup" \
    --workdir /workspace/rust \
    "$RUST_IMAGE" sh -euc '
      mkdir -p "$HOME"
      rustup toolchain install 1.99.1 --profile minimal --component rustfmt,clippy --no-self-update
      rustc --version | grep -Fx "rustc 1.99.1 (58cf8f9c3 2026-10-13)" >/dev/null
      cargo fmt --check
      cargo test --locked
      cargo clippy --locked --all-targets -- -D warnings
      cargo build --locked
    '
}

smoke() {
  [[ $# -eq 1 ]] || { usage >&2; exit 2; }
  command -v docker >/dev/null 2>&1 || fail 'Docker is required to run the process smoke.'
  prepare_state

  local env_file binary env_mode uid gid
  env_file="$1"
  [[ -f "$env_file" && ! -L "$env_file" ]] || fail 'Smoke requires a regular private environment file.'
  env_file="$(realpath -e -- "$env_file")"
  case "$env_file" in
    "$LOCAL_DIR"/*) ;;
    *) fail 'Smoke environment files must be stored under the ignored .local directory.' ;;
  esac
  env_mode="$(stat -c '%a' -- "$env_file")"
  [[ "$env_mode" == 600 ]] || fail 'Smoke environment file permissions must be 0600.'

  binary="$TARGET_DIR/debug/asteria-cafe-rust"
  [[ -f "$binary" && -x "$binary" && ! -L "$binary" ]] || fail 'Build the Rust binary first with scripts/rust-check.sh check.'
  [[ -f "$ROOT/rust/tests/menu_smoke.py" && ! -L "$ROOT/rust/tests/menu_smoke.py" ]] || fail 'Rust menu smoke test is missing or unsafe.'
  [[ -f "$ROOT/data/menu.json" && ! -L "$ROOT/data/menu.json" ]] || fail 'Rust menu seed input is missing or unsafe.'

  SMOKE_STAGE="$(mktemp -d -- "$LOCAL_DIR/rust-smoke.XXXXXXXX")"
  chmod 700 -- "$SMOKE_STAGE"
  cleanup_smoke() {
    if [[ -n "${MYSQL_CLIENT_ID:-}" ]]; then
      docker rm "$MYSQL_CLIENT_ID" >/dev/null 2>&1 || true
    fi
    rm -rf -- "$SMOKE_STAGE"
  }
  trap cleanup_smoke EXIT
  install -d -m 700 -- "$SMOKE_STAGE/rust/tests" "$SMOKE_STAGE/rust/bin" "$SMOKE_STAGE/rust/target" "$SMOKE_STAGE/data" "$SMOKE_STAGE/.local" "$SMOKE_STAGE/mysql/bin" "$SMOKE_STAGE/mysql/lib64" "$SMOKE_STAGE/mysql/share"
  install -m 600 -- "$ROOT/rust/tests/menu_smoke.py" "$SMOKE_STAGE/rust/tests/menu_smoke.py"
  install -m 700 -- "$binary" "$SMOKE_STAGE/rust/bin/asteria-cafe-rust"
  install -m 600 -- "$ROOT/data/menu.json" "$SMOKE_STAGE/data/menu.json"
  install -m 600 -- "$env_file" "$SMOKE_STAGE/.local/rust.env"

  MYSQL_CLIENT_ID="$(docker create "$MYSQL_IMAGE")"
  docker cp "$MYSQL_CLIENT_ID:/usr/bin/mysql" "$SMOKE_STAGE/mysql/bin/mysql.real"
  docker cp "$MYSQL_CLIENT_ID:/lib64/." "$SMOKE_STAGE/mysql/lib64/"
  docker cp "$MYSQL_CLIENT_ID:/usr/share/mysql-8.4/charsets" "$SMOKE_STAGE/mysql/share/charsets"
  # Keep the MySQL client libraries but never shadow Debian's glibc in the
  # Python runtime. The client wrapper supplies its private library path.
  find "$SMOKE_STAGE/mysql/lib64" -maxdepth 1 \( -name 'libc.so*' -o -name 'libm.so*' -o -name 'libresolv.so*' -o -name 'libpthread.so*' -o -name 'librt.so*' -o -name 'libdl.so*' -o -name 'libcrypt.so*' -o -name 'libutil.so*' -o -name 'libanl.so*' -o -name 'ld-linux*' \) -delete
  cat > "$SMOKE_STAGE/mysql/bin/mysql" <<'SH'
#!/bin/sh
exec env LD_LIBRARY_PATH=/workspace/mysql/lib64 /workspace/mysql/bin/mysql.real "$@"
SH
  chmod 700 -- "$SMOKE_STAGE/mysql/bin/mysql" "$SMOKE_STAGE/mysql/bin/mysql.real"
  docker rm "$MYSQL_CLIENT_ID" >/dev/null
  MYSQL_CLIENT_ID=''
  local allow_project_db=()
  if [[ "$env_file" == "$LOCAL_DIR/rust.env" ]]; then
    # The local database helper's one disposable schema may be used only at its
    # expected loopback endpoint; do not extend the override to another host.
    local db_line project_url='' project_url_count=0
    while IFS= read -r db_line || [[ -n "$db_line" ]]; do
      if [[ "$db_line" == DATABASE_URL=* ]]; then
        project_url="${db_line#DATABASE_URL=}"
        project_url_count=$((project_url_count + 1))
      fi
    done < "$env_file"
    [[ "$project_url_count" -eq 1 && "$project_url" == mysql://*:*@127.0.0.1:13370/asteria_rust ]] || fail 'The local project DB exception requires the helper-created loopback MySQL URL.'
    allow_project_db=(--env ASTERIA_TEST_ALLOW_PROJECT_DB=asteria_rust)
  fi

  uid="$(id -u)"
  gid="$(id -g)"
  docker run --rm --pull=missing \
    --network=host \
    --cpus=2 --memory=2g --pids-limit=128 \
    --cap-drop=ALL --security-opt=no-new-privileges \
    --read-only --tmpfs /tmp:rw,nosuid,nodev,size=64m \
    --tmpfs /workspace/rust/target:rw,nosuid,nodev,size=128m \
    --user "$uid:$gid" \
    --env HOME=/tmp/home \
    --env PATH=/workspace/mysql/bin:/usr/local/bin:/usr/bin:/bin \
    --env APP_ENV=test \
    --env ASTERIA_TEST_ENV=/workspace/.local/rust.env \
    "${allow_project_db[@]}" \
    --mount "type=bind,source=$SMOKE_STAGE,target=/workspace,readonly" \
    "$PYTHON_IMAGE" python3 /workspace/rust/tests/menu_smoke.py /workspace/rust/bin/asteria-cafe-rust
}

case "${1:-}" in
  --help|-h)
    usage
    ;;
  check)
    [[ $# -eq 1 ]] || { usage >&2; exit 2; }
    check
    ;;
  smoke)
    shift
    smoke "$@"
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
