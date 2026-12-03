#!/usr/bin/env python3
"""Run the Rust process smoke against a disposable Oracle MySQL 8.4 container.

The container lives only for this run: its data directory is a tmpfs, the
database name is random, and both the container and the private environment
files are removed before the script exits. Nothing here touches the project
database or any other service.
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

REPO = Path(__file__).resolve().parents[1]
LOCAL = REPO / ".local"
MYSQL_IMAGE = "mysql:8.4@sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00"


def run(args: list[str], *, check: bool = True, timeout: int = 60) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(args, text=True, capture_output=True, timeout=timeout)
    if check and result.returncode:
        raise RuntimeError(f"command failed ({result.returncode}): {' '.join(args[:2])}")
    return result


def write_private(path: Path, content: str) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
        os.fchmod(stream.fileno(), 0o600)


def main() -> int:
    if LOCAL.is_symlink() or not LOCAL.is_dir():
        raise SystemExit("private .local directory missing or unsafe")
    if LOCAL.stat().st_mode & 0o077:
        raise SystemExit("private .local permissions are not 0700-or-stricter")

    suffix = secrets.token_hex(5)
    database = f"asteria_test_{suffix}"
    user = f"asteria_test_{suffix}"
    app_password = secrets.token_hex(32)
    root_password = secrets.token_hex(32)
    container = f"asteria-smoke-{suffix}"
    mysql_env = LOCAL / f".smoke-mysql-{suffix}.env"
    rust_env = LOCAL / f".smoke-rust-{suffix}.env"

    container_id: str | None = None
    summary: dict[str, object] = {}
    mysql_mode = rust_mode = "unknown"

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]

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
        write_private(
            rust_env,
            f"APP_ENV=test\nDATABASE_URL=mysql://{user}:{app_password}@127.0.0.1:{port}/{database}\n",
        )
        mysql_mode = format(stat.S_IMODE(mysql_env.stat().st_mode), "03o")
        rust_mode = format(stat.S_IMODE(rust_env.stat().st_mode), "03o")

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
                f"127.0.0.1:{port}:3306",
                "--tmpfs",
                "/var/lib/mysql:rw,nosuid,nodev,size=1g",
                MYSQL_IMAGE,
            ]
        )
        container_id = started.stdout.strip()

        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            state = run(
                ["docker", "inspect", "--format", "{{.State.Status}}", container_id], check=False
            )
            if state.returncode or state.stdout.strip() != "running":
                raise RuntimeError("disposable MySQL container exited before readiness")
            logs = run(["docker", "logs", container_id], check=False)
            output = (logs.stdout + logs.stderr).lower()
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
            if logs.returncode == 0 and ping.returncode == 0 and "ready for connections" in output:
                break
            time.sleep(1)
        else:
            raise RuntimeError("disposable MySQL did not report readiness within 120 seconds")

        smoke = run(
            [str(REPO / "scripts" / "rust-check.sh"), "smoke", str(rust_env)],
            check=False,
            timeout=900,
        )
        stdout, stderr = smoke.stdout, smoke.stderr
        for secret in (
            app_password,
            root_password,
            f"mysql://{user}:{app_password}@127.0.0.1:{port}/{database}",
        ):
            stdout = stdout.replace(secret, "[REDACTED]")
            stderr = stderr.replace(secret, "[REDACTED]")
        if smoke.returncode:
            raise RuntimeError(f"smoke failed ({smoke.returncode})\n{stdout}\n{stderr}")

        summary = {
            "smoke_exit_code": smoke.returncode,
            "mysql_image": MYSQL_IMAGE,
            "database_type": "Oracle MySQL, disposable in tmpfs",
            "database_name_prefix": "asteria_test_",
            "host_bind": "127.0.0.1",
            "smoke_stderr_tail": stderr.strip().splitlines()[-3:] if stderr.strip() else [],
        }
    finally:
        if container_id:
            run(["docker", "rm", "--force", container_id], check=False)
            if run(["docker", "inspect", container_id], check=False).returncode == 0:
                raise RuntimeError("run-owned disposable MySQL container still exists")
        for path in (mysql_env, rust_env):
            try:
                path.unlink()
            except FileNotFoundError:
                pass
            if path.exists() or path.is_symlink():
                raise RuntimeError(f"private smoke env file remains: {path.name}")
        summary["container_removed"] = True
        summary["private_env_files_removed"] = True
        summary["private_env_modes"] = [mysql_mode, rust_mode]

    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
