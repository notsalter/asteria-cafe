#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
LOCAL_DIR="$ROOT/.local"
MYSQL_ENV="$LOCAL_DIR/mysql.env"
RUST_ENV="$LOCAL_DIR/rust.env"
COMPOSE=(docker compose --project-name asteria-rust --env-file "$MYSQL_ENV" --file "$ROOT/compose.rust.yml")

usage() {
  printf 'Usage: scripts/rust-db.sh up|down|status|env\n'
  printf '  up      Create private credentials if needed and start the isolated stack\n'
  printf '  down    Stop this stack without removing its database volume\n'
  printf '  status  Show this stack status\n'
  printf '  env     Print the private Rust connection env-file path only\n'
}

require_private_dir() {
  if [[ -L "$LOCAL_DIR" ]]; then
    printf 'Refusing to use a symlinked private directory.\n' >&2
    exit 1
  fi
}

make_credentials() {
  require_private_dir
  mkdir -p "$LOCAL_DIR"
  if [[ -L "$LOCAL_DIR" || ! -d "$LOCAL_DIR" ]]; then
    printf 'Refusing to use an unsafe private directory.\n' >&2
    exit 1
  fi
  chmod 700 "$LOCAL_DIR"
  python3 - "$MYSQL_ENV" "$RUST_ENV" <<'PY'
import os
import re
import secrets
import stat
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

mysql_path, rust_path = map(Path, sys.argv[1:])


def read_env(path):
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        if "=" not in line:
            raise ValueError("invalid env data")
        key, value = line.split("=", 1)
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key) or key in values:
            raise ValueError("invalid env data")
        values[key] = value
    return values


def write_new(path, contents):
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(contents.encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
            os.fchmod(stream.fileno(), 0o600)
    except (OSError, UnicodeError, ValueError):
        print("Unable to create private credential pair; refusing to start.", file=sys.stderr)
        raise SystemExit(1)


def validate_pair():
    for path in (mysql_path, rust_path):
        if not stat.S_ISREG(path.lstat().st_mode):
            raise ValueError("invalid credential file")

    mysql = read_env(mysql_path)
    rust = read_env(rust_path)
    required = ("MYSQL_DATABASE", "MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD")
    if any(not mysql.get(key) for key in required):
        raise ValueError("incomplete MySQL env data")
    for key in ("MYSQL_PASSWORD", "MYSQL_ROOT_PASSWORD"):
        if not re.fullmatch(r"[0-9a-f]{64}", mysql[key]):
            raise ValueError("unsupported credential format")
    if mysql["MYSQL_DATABASE"] != "asteria_rust" or mysql["MYSQL_USER"] != "asteria_rust_app":
        raise ValueError("unexpected MySQL application settings")

    database_url = rust.get("DATABASE_URL", "")
    expected_url = (
        f"mysql://{mysql['MYSQL_USER']}:{mysql['MYSQL_PASSWORD']}"
        "@127.0.0.1:13370/asteria_rust"
    )
    if database_url != expected_url:
        raise ValueError("inconsistent Rust database URL")


mysql_exists = os.path.lexists(mysql_path)
rust_exists = os.path.lexists(rust_path)
if mysql_exists != rust_exists:
    print("Credential pair is incomplete; refusing to rotate or infer credentials.", file=sys.stderr)
    raise SystemExit(1)

if not mysql_exists:
    password = secrets.token_hex(32)
    root_password = secrets.token_hex(32)
    write_new(
        mysql_path,
        "MYSQL_DATABASE=asteria_rust\nMYSQL_USER=asteria_rust_app\n"
        f"MYSQL_PASSWORD={password}\nMYSQL_ROOT_PASSWORD={root_password}\n",
    )
    write_new(
        rust_path,
        f"DATABASE_URL=mysql://asteria_rust_app:{password}@127.0.0.1:13370/asteria_rust\n",
    )
else:
    try:
        validate_pair()
        os.chmod(mysql_path, 0o600)
        os.chmod(rust_path, 0o600)
    except (OSError, UnicodeError, ValueError):
        print("Existing credential pair is invalid or inconsistent; refusing to start.", file=sys.stderr)
        raise SystemExit(1)
PY
}

case "${1:-}" in
  --help|-h)
    usage
    ;;
  up)
    command -v docker >/dev/null 2>&1 || { printf 'docker is required\n' >&2; exit 1; }
    make_credentials
    "${COMPOSE[@]}" up --detach >/dev/null
    printf 'Rust MySQL and phpMyAdmin are running (127.0.0.1:13370, 127.0.0.1:18085).\n'
    printf 'Private application environment: %s\n' "$RUST_ENV"
    ;;
  down)
    require_private_dir
    [[ -f "$MYSQL_ENV" ]] || { printf 'No local Rust database credentials; nothing to stop.\n'; exit 0; }
    "${COMPOSE[@]}" down >/dev/null
    printf 'Rust database services stopped; named database volume retained.\n'
    ;;
  status)
    require_private_dir
    if [[ ! -f "$MYSQL_ENV" ]]; then
      printf 'Rust database stack has not been initialized.\n'
      exit 0
    fi
    "${COMPOSE[@]}" ps --format table
    ;;
  env)
    require_private_dir
    [[ -f "$RUST_ENV" ]] || { printf 'Run scripts/rust-db.sh up first.\n' >&2; exit 1; }
    printf '%s\n' "$RUST_ENV"
    ;;
  *)
    usage >&2
    exit 2
    ;;
esac
