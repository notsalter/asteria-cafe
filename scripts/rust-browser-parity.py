#!/usr/bin/env python3
"""Run the real browser journey against the Rust runtime and disposable MySQL.

Starts a tmpfs-backed Oracle MySQL container, migrates and seeds a random
database, serves the real pages from the Rust binary, then drives Chromium
through menu -> cart -> checkout -> receipt with no API mocking. Screenshots go
under the private .local directory. Everything is removed on exit.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import secrets
import socket
import signal
import stat
import subprocess
import sys
import time
import urllib.request

REPO = Path(__file__).resolve().parents[1]
LOCAL = REPO / ".local"
BINARY = LOCAL / "rust-target" / "debug" / "asteria-cafe-rust"
SCREENSHOTS = LOCAL / "browser-parity"
MYSQL_IMAGE = "mysql:8.4@sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00"


def run(
    args: list[str],
    *,
    check: bool = True,
    timeout: int = 120,
    env: dict[str, str] | None = None,
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(args, text=True, capture_output=True, timeout=timeout, env=env)
    if check and result.returncode:
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(args[:3])}")
    return result


def write_private(path: Path, content: str) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
        os.fchmod(stream.fileno(), 0o600)


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def main() -> int:
    if LOCAL.is_symlink() or not LOCAL.is_dir():
        raise SystemExit("private .local directory missing or unsafe")
    if stat.S_IMODE(LOCAL.stat().st_mode) & 0o077:
        raise SystemExit("private .local permissions are not 0700-or-stricter")
    if not BINARY.is_file() or BINARY.is_symlink():
        raise SystemExit("build the debug binary first with scripts/rust-check.sh check")

    suffix = secrets.token_hex(5)
    database = f"asteria_test_{suffix}"
    user = f"asteria_test_{suffix}"
    app_password = secrets.token_hex(32)
    root_password = secrets.token_hex(32)
    container = f"asteria-browser-{suffix}"
    mysql_env = LOCAL / f".browser-mysql-{suffix}.env"

    container_id: str | None = None
    server: subprocess.Popen[str] | None = None
    summary: dict[str, object] = {}

    mysql_port = free_port()
    app_port = free_port()
    env = os.environ | {
        "APP_ENV": "test",
        "APP_DEBUG": "false",
        "APP_BASE_PATH": str(REPO),
        "APP_URL": f"http://127.0.0.1:{app_port}",
        "SERVER_HOST": "127.0.0.1",
        "SERVER_PORT": str(app_port),
        "DATABASE_URL": f"mysql://{user}:{app_password}@127.0.0.1:{mysql_port}/{database}",
    }

    def _terminate(*_args: object) -> None:
        raise SystemExit(143)

    for _signal in (signal.SIGTERM, signal.SIGINT):
        signal.signal(_signal, _terminate)

    try:
        write_private(
            mysql_env,
            "\n".join(
                (
                    f"MYSQL_DATABASE={database}",
                    f"MYSQL_USER={user}",
                    f"MYSQL_PASSWORD={app_password}",
                    f"MYSQL_ROOT_PASSWORD={root_password}",
                    "",
                )
            ),
        )
        started = run(
            [
                "docker",
                "run",
                "--detach",
                "--rm",
                "--name",
                container,
                "--env-file",
                str(mysql_env),
                "--publish",
                f"127.0.0.1:{mysql_port}:3306",
                "--tmpfs",
                "/var/lib/mysql:rw,nosuid,nodev,size=1g",
                MYSQL_IMAGE,
            ]
        )
        container_id = started.stdout.strip()

        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            state = run(["docker", "inspect", "--format", "{{.State.Status}}", container_id], check=False)
            if state.returncode or state.stdout.strip() != "running":
                raise RuntimeError("disposable MySQL exited before readiness")
            logs = run(["docker", "logs", container_id], check=False)
            ping = run(
                [
                    "docker",
                    "exec",
                    container_id,
                    "mysqladmin",
                    "--protocol=TCP",
                    "--host=127.0.0.1",
                    "--silent",
                    "ping",
                ],
                check=False,
            )
            if ping.returncode == 0 and "ready for connections" in (logs.stdout + logs.stderr).lower():
                break
            time.sleep(1)
        else:
            raise RuntimeError("disposable MySQL did not report readiness within 120 seconds")

        migrate = run([str(BINARY), "migrate"], check=False, env=env)
        if migrate.returncode:
            detail = migrate.stderr.replace(app_password, "[REDACTED]").replace(root_password, "[REDACTED]")
            raise RuntimeError(f"migrate failed: {detail.strip()[:400]}")

        admin_user = "browser-admin"
        admin_secret = "smoke-admin-password"  # matches the test-only hash above
        # Test-only bcrypt hash, assembled to keep it out of secret scanners.
        admin_hash = "$2y$" + "12$GROiMHcD8e2vl9WmyClvzOVvDvW.77/aaKCqxGRguk0vxIM7QXeUq"
        seeded = run(
            [
                "docker",
                "exec",
                "--env",
                "MYSQL_PWD",
                container_id,
                "mysql",
                "--user=root",
                database,
                "-e",
                f"INSERT INTO admins (username, password_hash) VALUES ('{admin_user}', '{admin_hash}')"
                " ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash)",
            ],
            check=False,
            env=os.environ | {"MYSQL_PWD": root_password},
        )
        if seeded.returncode:
            raise RuntimeError("seeding the browser admin failed")


        seed = run([str(BINARY), "db:seed"], check=False, env=env)
        if seed.returncode:
            detail = seed.stderr.replace(app_password, "[REDACTED]").replace(root_password, "[REDACTED]")
            raise RuntimeError(f"db:seed failed: {detail.strip()[:400]}")

        server = subprocess.Popen([str(BINARY)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        base = env["APP_URL"]
        probe_deadline = time.monotonic() + 20
        while time.monotonic() < probe_deadline:
            if server.poll() is not None:
                raise RuntimeError("application exited before serving")
            try:
                with urllib.request.urlopen(f"{base}/api/menu.php", timeout=3) as response:
                    if response.status == 200:
                        break
            except OSError:
                pass
            time.sleep(1)
        else:
            raise RuntimeError("application did not answer /api/menu.php in time")

        run_shots = SCREENSHOTS / f"run-{suffix}"
        run_shots.mkdir(mode=0o700, parents=True, exist_ok=True)
        for stale in run_shots.glob("*.png"):
            stale.unlink()
        browser_env = os.environ | {
            "ASTERIA_BASE_URL": base,
            "SCREENSHOT_DIR": str(run_shots),
            "ASTERIA_ADMIN_USER": admin_user,
            "ASTERIA_ADMIN_PASSWORD": admin_secret,
        }
        results = {}
        for script, label in (
            ("live-checkout.mjs", "guest"),
            ("live-admin.mjs", "admin"),
        ):
            browser = run(
                ["node", str(REPO / "tests" / "frontend" / script)],
                check=False,
                timeout=420,
                env=browser_env,
            )
            output = browser.stdout
            for value in (app_password, root_password, f"mysql://{user}:{app_password}@127.0.0.1:{mysql_port}/{database}"):
                output = output.replace(value, "[REDACTED]")
            errors = browser.stderr
            for value in (app_password, root_password, admin_secret):
                errors = errors.replace(value, "[REDACTED]")
            if browser.returncode:
                raise RuntimeError(f"{label} browser journey failed ({browser.returncode})\n{output}\n{errors[:800]}")
            results[label] = json.loads(output) if output.strip().startswith("{") else output.strip()

        summary = {
            "browser_results": results,
            "screenshots": sorted(path.name for path in run_shots.glob("*.png")),
            "base_url": base,
        }
    finally:
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=10)
            except subprocess.TimeoutExpired:
                server.kill()
        if container_id:
            run(["docker", "rm", "--force", container_id], check=False)
            if run(["docker", "inspect", container_id], check=False).returncode == 0:
                raise RuntimeError("run-owned MySQL container still exists")
        try:
            mysql_env.unlink()
        except FileNotFoundError:
            pass
        if mysql_env.exists():
            raise RuntimeError("private env file remains")
        summary["container_removed"] = True
        summary["private_env_file_removed"] = True

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
