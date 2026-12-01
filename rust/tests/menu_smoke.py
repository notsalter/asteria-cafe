import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit, urlunsplit
from urllib.request import Request, urlopen


EXPECTED_HEADERS = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
}
OUTAGE_MESSAGE = "Layanan sementara tidak tersedia. Silakan coba lagi."


def load_test_env():
    env_path = os.environ.get("ASTERIA_TEST_ENV")
    if not env_path:
        raise AssertionError("ASTERIA_TEST_ENV must name a private test environment file")
    env_file = Path(env_path)
    if env_file.stat().st_mode & 0o077:
        raise AssertionError("test environment file permissions must be 0600 or stricter")
    values = {}
    for line in env_file.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip().strip("\"'")
    if values.get("APP_ENV", os.environ.get("APP_ENV")) != "test":
        raise AssertionError("APP_ENV=test is required")
    database_url = values.get("DATABASE_URL", "")
    try:
        parsed = urlsplit(database_url)
        database_name = unquote(parsed.path.lstrip("/").split("/", 1)[0])
    except ValueError:
        raise AssertionError("DATABASE_URL is invalid") from None
    if parsed.scheme != "mysql" or parsed.hostname not in {"localhost", "127.0.0.1", "::1"}:
        raise AssertionError("DATABASE_URL must target local MySQL")
    if not database_name.startswith("asteria_test") and database_name != os.environ.get("ASTERIA_TEST_ALLOW_PROJECT_DB"):
        raise AssertionError("destructive test guard requires asteria_test* or explicitly allowed project DB")
    return values


def invoke(binary, *args, env, expect_success=True):
    try:
        result = subprocess.run(
            [str(binary), *args],
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )
    except subprocess.TimeoutExpired:
        raise AssertionError("application command exceeded its test timeout") from None
    if expect_success and result.returncode != 0:
        raise AssertionError(f"application command {args[0]} failed ({result.returncode}); output suppressed")
    return result


def mysql_quote(value):
    return '"' + str(value).replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r") + '"'


class MysqlClient:
    def __init__(self, env):
        executable = shutil.which("mysql")
        if executable is None:
            raise AssertionError("mysql client is required for the real-MySQL edit test")
        self.executable: str = executable
        parsed = urlsplit(env["DATABASE_URL"])
        self.values = {
            "host": parsed.hostname or "127.0.0.1",
            "port": parsed.port or 3306,
            "user": unquote(parsed.username or ""),
            "password": unquote(parsed.password or ""),
            "database": unquote(parsed.path.lstrip("/").split("/", 1)[0]),
        }
        self.option_file = None

    def __enter__(self):
        target_dir = Path(__file__).resolve().parents[1] / "target"
        target_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd, name = tempfile.mkstemp(prefix=".mysql-test-", suffix=".cnf", dir=target_dir)
        self.option_file = Path(name)
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w") as options:
            options.write("[client]\n")
            for key, value in self.values.items():
                options.write(f"{key}={mysql_quote(value)}\n")
        return self

    def __exit__(self, *_):
        if self.option_file is not None:
            self.option_file.unlink(missing_ok=True)

    def query(self, sql):
        if self.option_file is None:
            raise AssertionError("MySQL fixture client is not initialized")
        try:
            result = subprocess.run(
                [
                    self.executable,
                    f"--defaults-extra-file={self.option_file}",
                    "--batch",
                    "--raw",
                    "--skip-column-names",
                    "--execute",
                    sql,
                ],
                capture_output=True,
                text=True,
                timeout=8,
            )
        except subprocess.TimeoutExpired:
            raise AssertionError("MySQL fixture query exceeded its timeout") from None
        if result.returncode != 0:
            raise AssertionError("MySQL fixture operation failed; client output suppressed")
        return result.stdout.rstrip("\n")


def reserve_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def stop_server(server):
    if server.poll() is None:
        server.terminate()
        try:
            server.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server.kill()
            server.wait(timeout=5)


def start_server(binary, env):
    port = reserve_port()
    server_env = env.copy()
    server_env["APP_URL"] = f"http://127.0.0.1:{port}"
    server_env["SERVER_HOST"] = "127.0.0.1"
    server_env["SERVER_PORT"] = str(port)
    try:
        server = subprocess.Popen(
            [str(binary)],
            env=server_env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    except OSError:
        raise AssertionError("application process could not be started") from None
    base = server_env["APP_URL"]
    deadline = time.monotonic() + 10
    try:
        while time.monotonic() < deadline:
            if server.poll() is not None:
                raise AssertionError("application process exited before serving HTTP")
            try:
                status, _, _ = http_get(base + "/up", timeout=0.5)
                if status == 200:
                    return server, base
            except AssertionError:
                pass
            time.sleep(0.1)
        raise AssertionError("application did not become healthy before timeout")
    except BaseException:
        stop_server(server)
        raise


def http_request(url, method="GET", timeout: float = 4):
    request = Request(url, method=method)
    try:
        try:
            response = urlopen(request, timeout=timeout)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read()
    except (OSError, URLError, TimeoutError):
        raise AssertionError("HTTP request did not receive a response before timeout") from None


def http_get(url, timeout: float = 4):
    return http_request(url, timeout=timeout)


def json_payload(body, failure_message):
    try:
        return json.loads(body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise AssertionError(failure_message) from None


def assert_api_headers(headers):
    for name, expected in EXPECTED_HEADERS.items():
        assert headers.get(name) == expected, f"API header contract mismatch: {name}"


def assert_menu_payload(payload, expected_items):
    assert type(payload) is dict and set(payload) == {"items", "tax_rate", "demo"}, "API JSON top-level shape mismatch"
    assert payload["tax_rate"] == 0.1 and type(payload["tax_rate"]) is float, "API tax rate mismatch"
    assert payload["demo"] is True, "API demo flag mismatch"
    items = payload["items"]
    assert type(items) is list and len(items) == 14, "API menu item count mismatch"
    item_keys = {"id", "name", "description", "category", "price", "available"}
    assert all(type(item) is dict and set(item) == item_keys for item in items), "API menu item shape mismatch"
    assert all(type(item["price"]) is int for item in items), "API menu prices must be integers"
    assert all(type(item["available"]) is bool for item in items), "API availability must be boolean"
    assert items == expected_items, "API menu data or ordering differs from the seeded contract"


class MenuSmoke(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        binary = Path(sys.argv[1]).resolve()
        if not binary.is_file():
            raise AssertionError("application binary is missing")
        cls.binary = binary
        cls.env = os.environ | load_test_env()
        cls.env["APP_DEBUG"] = "false"
        for command in (("migrate",), ("migrate",), ("db:seed",), ("db:seed",)):
            invoke(cls.binary, *command, env=cls.env)
        categories = ["Kopi", "Non-kopi", "Makanan", "Manis"]
        source = json.loads((Path(__file__).resolve().parents[2] / "data/menu.json").read_text())
        cls.expected_items = sorted(source, key=lambda item: (categories.index(item["category"]), item["id"]))
        cls.server, cls.base = start_server(cls.binary, cls.env)

    @classmethod
    def tearDownClass(cls):
        if hasattr(cls, "server"):
            stop_server(cls.server)

    def test_01_get_matches_php_contract(self):
        status, headers, body = http_get(self.base + "/api/menu.php")
        assert status == 200, "menu GET must return HTTP 200"
        assert_api_headers(headers)
        payload = json_payload(body, "menu GET body must be valid JSON")
        assert_menu_payload(payload, self.expected_items)

    def test_02_database_edits_are_visible_and_seed_is_idempotent(self):
        menu_id = "kopi-susu"
        with MysqlClient(self.env) as mysql:
            row = mysql.query(f"SELECT price, available FROM menu WHERE id = '{menu_id}'")
            assert row, "seeded edit fixture is missing"
            values = row.split("\t")
            assert len(values) == 2 and values[1] in {"0", "1"}, "seeded edit fixture has an invalid shape"
            original_price, original_available = int(values[0]), int(values[1])
            original_count = int(mysql.query("SELECT COUNT(*) FROM menu"))
            changed_price = original_price + 1 if original_price < 1_000_000 else original_price - 1
            changed_available = 1 - original_available
            try:
                mysql.query(
                    f"UPDATE menu SET price = {changed_price}, available = {changed_available} WHERE id = '{menu_id}'"
                )
                status, _, body = http_get(self.base + "/api/menu.php")
                assert status == 200, "edited menu GET must return HTTP 200"
                payload = json_payload(body, "edited menu response must be valid JSON")
                edited = next((item for item in payload.get("items", []) if item.get("id") == menu_id), None)
                assert edited is not None, "edited menu item is missing from API response"
                assert edited["price"] == changed_price and edited["available"] is bool(changed_available), "database edit was not reflected by the API"

                invoke(self.binary, "db:seed", env=self.env)
                invoke(self.binary, "db:seed", env=self.env)
                persisted = mysql.query(f"SELECT price, available FROM menu WHERE id = '{menu_id}'")
                count_after_seed = int(mysql.query("SELECT COUNT(*) FROM menu"))
                assert persisted == f"{changed_price}\t{changed_available}", "seeding overwrote an existing menu edit"
                assert count_after_seed == original_count, "repeated seeding changed the menu row count"
                status, _, body = http_get(self.base + "/api/menu.php")
                assert status == 200, "menu GET after seeding must return HTTP 200"
                payload = json_payload(body, "menu response after seeding must be valid JSON")
                edited = next((item for item in payload.get("items", []) if item.get("id") == menu_id), None)
                assert edited is not None and edited["price"] == changed_price and edited["available"] is bool(changed_available), "seeded menu edit was not preserved in the API"
            finally:
                mysql.query(
                    f"UPDATE menu SET price = {original_price}, available = {original_available} WHERE id = '{menu_id}'"
                )
                restored = mysql.query(f"SELECT price, available FROM menu WHERE id = '{menu_id}'")
                assert restored == f"{original_price}\t{original_available}", "menu fixture restoration failed"

    def test_03_read_only_get_foundation_rejects_methods_including_unimplemented_patch_and_keeps_unregistered_paths_404(self):
        expected_error = {"error": "Metode tidak diizinkan."}
        for method in ("HEAD", "OPTIONS", "POST", "PUT", "DELETE", "PATCH", "TRACE"):
            with self.subTest(method=method):
                status, headers, body = http_request(self.base + "/api/menu.php", method=method)
                assert status == 405, f"menu {method} must return HTTP 405"
                assert_api_headers(headers)
                assert headers.get("Allow") == "GET", "read-only menu API must advertise only GET"
                if method == "HEAD":
                    assert body == b"", "menu HEAD 405 must not include an HTTP body"
                else:
                    payload = json_payload(body, f"menu {method} 405 body must be valid JSON")
                    assert payload == expected_error, f"menu {method} error must match the sanitized PHP contract"

        for path in ("/api/menu.php/extra", "/api/menu.php.bak", "/api/menu"):
            with self.subTest(path=path, method="GET"):
                status, _, body = http_request(self.base + path, method="GET")
                assert status == 404, f"unregistered path {path} must remain HTTP 404"
                assert b'"items"' not in body, f"unregistered path {path} must not serve menu data"
            with self.subTest(path=path, method="POST"):
                status, _, body = http_request(self.base + path, method="POST")
                assert status == 404, f"unregistered path {path} must not expose a write handler"
                assert b'"items"' not in body, f"unregistered path {path} must not serve menu data"

    def test_04_unreachable_mysql_fails_closed(self):
        parsed = urlsplit(self.env["DATABASE_URL"])
        outage_env = self.env.copy()
        outage_env["DATABASE_URL"] = urlunsplit(
            ("mysql", "probe:invalid@127.0.0.1:1", parsed.path, "", "")
        )
        outage_env["APP_DEBUG"] = "false"
        server, base = start_server(self.binary, outage_env)
        try:
            status, headers, body = http_get(base + "/api/menu.php", timeout=5)
            assert status == 503, "unavailable MySQL must produce HTTP 503"
            assert_api_headers(headers)
            payload = json_payload(body, "database error response must be valid JSON")
            assert payload == {"error": OUTAGE_MESSAGE}, "database error response must match the sanitized PHP contract"
            body_text = body.decode("utf-8", errors="replace")
            assert "probe:invalid" not in body_text and "SQLSTATE" not in body_text and "SELECT" not in body_text, "database error response exposed internal details"
        finally:
            stop_server(server)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]], verbosity=2)
