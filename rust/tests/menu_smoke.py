import json
import os
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import secrets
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
        fd, name = tempfile.mkstemp(prefix=".mysql-test-", suffix=".cnf")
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


def http_request(url, method="GET", timeout: float = 4, headers=None):
    request = Request(url, method=method, headers=headers or {})
    try:
        try:
            response = urlopen(request, timeout=timeout)
        except HTTPError as error:
            response = error
        with response:
            return response.status, response.headers, response.read()
    except (OSError, URLError, TimeoutError):
        raise AssertionError("HTTP request did not receive a response before timeout") from None


def json_request(url, payload, method="POST", headers=None, timeout: float = 6):
    request = Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        method=method,
        headers={"content-type": "application/json", **(headers or {})},
    )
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

        status, headers, body = http_get(cls.base + "/api/session.php")
        assert status == 200, "session endpoint must answer before checkout tests"
        cookie_header = headers.get("Set-Cookie")
        assert cookie_header, "session endpoint must set a cookie"
        cls.csrf_cookie = cookie_header.split(";", 1)[0]
        cls.csrf_token = json_payload(body, "session body must be valid JSON")["csrf_token"]
        cls.csrf_headers = {"cookie": cls.csrf_cookie, "x-csrf-token": cls.csrf_token}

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
        for method in ("HEAD", "OPTIONS", "POST", "PUT", "DELETE", "PATCH", "TRACE", "CONNECT"):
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


    def checkout_payload(self, key, items=None, name="Sari", order_type="takeaway", table=None):
        payload = {
            "customer_name": name,
            "order_type": order_type,
            "idempotency_key": key,
            "items": items or [{"id": "kopi-susu", "quantity": 2}, {"id": "teh-leci", "quantity": 1}],
        }
        if table is not None:
            payload["table_number"] = table
        return payload

    def test_05_checkout_persists_server_priced_order_and_replays(self):
        hex_lower = set("0123456789abcdef")
        with MysqlClient(self.env) as mysql:
            prices, names = {}, {}
            for menu_id in ("kopi-susu", "teh-leci"):
                row = mysql.query(f"SELECT price, available, name FROM menu WHERE id = '{menu_id}'")
                price, available, name = row.split("\t")
                assert available == "1", f"{menu_id} must be available for this test"
                prices[menu_id], names[menu_id] = int(price), name
            orders_before = int(mysql.query("SELECT COUNT(*) FROM orders"))

        key = "smoke-" + secrets.token_hex(8)
        payload = self.checkout_payload(key)
        status, headers, body = json_request(self.base + "/api/orders.php", payload, headers=self.csrf_headers)
        assert status == 201, "checkout must create the order with HTTP 201"
        assert_api_headers(headers)
        order = json_payload(body, "checkout body must be valid JSON")["order"]
        subtotal = prices["kopi-susu"] * 2 + prices["teh-leci"]
        tax = (subtotal + 5) // 10
        assert order["subtotal"] == subtotal, "subtotal must come from server prices"
        assert order["tax"] == tax, "tax must follow the retained PHP rounding"
        assert order["total"] == subtotal + tax, "total must be subtotal plus tax"
        assert order["demo"] is True and order["status"] == "received"
        token = order["receipt_token"]
        assert len(token) == 64 and set(token) <= hex_lower, "receipt token must be 64 lowercase hex characters"
        assert order["items"] == [
            {"id": "kopi-susu", "name": names["kopi-susu"], "price": prices["kopi-susu"], "quantity": 2},
            {"id": "teh-leci", "name": names["teh-leci"], "price": prices["teh-leci"], "quantity": 1},
        ], "order items must be immutable server-side snapshots"

        replay_status, _, replay_body = json_request(self.base + "/api/orders.php", payload, headers=self.csrf_headers)
        assert replay_status == 200, "an identical retry must replay the order with HTTP 200"
        assert json_payload(replay_body, "replay body must be valid JSON")["order"]["id"] == order["id"]

        conflict = self.checkout_payload(key, items=[{"id": "kopi-susu", "quantity": 3}, {"id": "teh-leci", "quantity": 1}])
        conflict_status, _, conflict_body = json_request(self.base + "/api/orders.php", conflict, headers=self.csrf_headers)
        assert conflict_status == 409, "reusing a key for a different payload must return HTTP 409"
        assert json_payload(conflict_body, "conflict body must be valid JSON") == {
            "error": "Kunci sudah digunakan untuk pesanan berbeda."
        }

        receipt_status, receipt_headers, receipt_body = http_request(
            self.base + f"/api/orders.php?id={order['id']}", headers={"x-receipt-token": token}
        )
        assert receipt_status == 200, "the bearer header must open the private receipt"
        assert_api_headers(receipt_headers)
        assert json_payload(receipt_body, "receipt body must be valid JSON")["order"]["id"] == order["id"]

        wrong = "0" * 64 if token != "0" * 64 else "1" * 64
        for headers, label in (({"x-receipt-token": wrong}, "wrong token"), ({}, "missing token")):
            status, _, body = http_request(self.base + f"/api/orders.php?id={order['id']}", headers=headers)
            assert status == 403, f"{label} must be refused with HTTP 403"
            assert json_payload(body, "denied receipt body must be valid JSON") == {"error": "Akses struk ditolak."}

        unknown = "a" * 32 if order["id"] != "a" * 32 else "b" * 32
        status, _, _ = http_request(self.base + f"/api/orders.php?id={unknown}", headers={"x-receipt-token": token})
        assert status == 403, "an unknown order must not reveal its existence"
        status, _, body = http_request(self.base + "/api/orders.php?id=zz", headers={"x-receipt-token": token})
        assert status == 404 and json_payload(body, "bad id body must be valid JSON") == {"error": "Pesanan tidak ditemukan."}
        status, _, body = http_request(self.base + "/api/orders.php?id=zz")
        assert status == 403 and json_payload(body, "token-first body must be valid JSON") == {"error": "Akses struk ditolak."}, (
            "the token check must precede the id-shape check, as in the retained PHP"
        )
        status, _, body = http_request(self.base + "/api/orders.php")
        assert status == 401 and json_payload(body, "guest list body must be valid JSON") == {"error": "Silakan masuk sebagai admin."}
        status, headers, body = http_request(self.base + "/api/orders.php", method="PUT")
        assert status == 405 and headers.get("Allow") == "GET, POST"
        assert json_payload(body, "405 body must be valid JSON") == {"error": "Metode tidak diizinkan."}

        with MysqlClient(self.env) as mysql:
            orders_after = int(mysql.query("SELECT COUNT(*) FROM orders"))
            token_rows = int(mysql.query(f"SELECT COUNT(*) FROM orders WHERE receipt_token = '{token}'"))
        assert orders_after == orders_before + 1, "replay and conflict must not create extra orders"
        assert token_rows == 1, "the receipt token must be unique to this order"

    def test_06_checkout_validation_matches_php(self):
        key = "smoke-" + secrets.token_hex(8)
        cases = [
            (self.checkout_payload(key, name="  "), "Nama harus berisi 1–80 karakter."),
            (self.checkout_payload(key, order_type="dine-in"), "Nomor meja harus 1–50."),
            (self.checkout_payload(key, table=0), "Pesanan bawa pulang tidak memakai nomor meja."),
            (self.checkout_payload(key, table=51), "Pesanan bawa pulang tidak memakai nomor meja."),
            (self.checkout_payload(key, items=["x"]), "Item tidak valid."),
            (
                self.checkout_payload(key, items=[{"id": "kopi-susu", "quantity": 1}, {"id": "kopi-susu", "quantity": 2}]),
                "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat.",
            ),
            (self.checkout_payload(key, items=[{"id": "kopi-susu", "quantity": 0}]), "Item atau jumlah tidak valid; jumlah harus 1–20, tanpa duplikat."),
            (self.checkout_payload(key, items=[{"id": "menu-tidak-ada", "quantity": 1}]), "Menu tidak tersedia."),
            (self.checkout_payload(key, items=[{"id": f"item-{index}", "quantity": 1} for index in range(31)]), "Pesanan harus berisi 1–30 baris."),
        ]
        for payload, message in cases:
            with self.subTest(message=message):
                status, headers, body = json_request(self.base + "/api/orders.php", payload, headers=self.csrf_headers)
                assert status == 422, f"invalid checkout must return HTTP 422: {message}"
                assert_api_headers(headers)
                assert json_payload(body, "validation body must be valid JSON") == {"error": message}

        status, _, body = http_request(self.base + "/api/orders.php", method="POST", headers=self.csrf_headers)
        assert status == 415, "a non-JSON content type must return HTTP 415"
        assert json_payload(body, "415 body must be valid JSON") == {"error": "Gunakan application/json."}

        oversize = json.dumps({"customer_name": "Sari", "padding": "a" * 70_000}).encode("utf-8")
        request = Request(
            self.base + "/api/orders.php",
            data=oversize,
            method="POST",
            headers={"content-type": "application/json", **self.csrf_headers},
        )
        try:
            try:
                response = urlopen(request, timeout=10)
            except HTTPError as error:
                response = error
            with response:
                status, body = response.status, response.read()
        except (OSError, URLError, TimeoutError):
            raise AssertionError("oversize request did not receive a response") from None
        assert status == 413, "a body just over the 64 KiB contract must return HTTP 413"
        assert json_payload(body, "oversize body must be valid JSON") == {"error": "Permintaan terlalu besar."}

        for method, path in (("OPTIONS", "/api/orders.php"), ("GET", "/api/menu.php")):
            with self.subTest(cors=f"{method} {path}"):
                status, headers, _ = http_request(
                    self.base + path,
                    method=method,
                    headers={"origin": "https://evil.example", "access-control-request-method": "POST"},
                )
                assert headers.get("Access-Control-Allow-Origin") is None, (
                    f"{method} {path} must not grant cross-origin access"
                )

    def test_07_unavailable_menu_is_rejected_without_writing(self):
        with MysqlClient(self.env) as mysql:
            original = mysql.query("SELECT available FROM menu WHERE id = 'teh-leci'")
            orders_before = int(mysql.query("SELECT COUNT(*) FROM orders"))
            mysql.query("UPDATE menu SET available = 0 WHERE id = 'teh-leci'")
            try:
                status, _, body = json_request(
                    self.base + "/api/orders.php",
                    self.checkout_payload("smoke-" + secrets.token_hex(8), items=[{"id": "teh-leci", "quantity": 1}]),
                    headers=self.csrf_headers,
                )
                assert status == 422, "an unavailable item must be rejected with HTTP 422"
                assert json_payload(body, "unavailable body must be valid JSON") == {"error": "Menu tidak tersedia."}
                assert int(mysql.query("SELECT COUNT(*) FROM orders")) == orders_before, "a rejected order must not be written"
            finally:
                mysql.query(f"UPDATE menu SET available = {original} WHERE id = 'teh-leci'")

    def test_08_injected_write_failure_rolls_back(self):
        key = "smoke-" + secrets.token_hex(8)
        rollback_env = self.env.copy()
        rollback_env["ASTERIA_TEST_FAIL_ORDER_WRITE"] = "1"
        server, base = start_server(self.binary, rollback_env)
        try:
            status, _, body = json_request(base + "/api/orders.php", self.checkout_payload(key), headers=self.csrf_headers)
            assert status == 503, "an injected database failure must fail closed with HTTP 503"
            assert json_payload(body, "failure body must be valid JSON") == {
                "error": "Layanan sementara tidak tersedia. Silakan coba lagi."
            }
        finally:
            stop_server(server)
        with MysqlClient(self.env) as mysql:
            assert mysql.query(f"SELECT COUNT(*) FROM orders WHERE idempotency_key = '{key}'") == "0", "the failed transaction must leave no order"
            assert mysql.query(
                f"SELECT COUNT(*) FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.idempotency_key = '{key}'"
            ) == "0", "the failed transaction must leave no order items"

    def test_09_concurrent_identical_requests_create_one_order(self):
        key = "smoke-" + secrets.token_hex(8)
        payload = self.checkout_payload(key)

        def submit(body):
            status, _, raw = json_request(self.base + "/api/orders.php", body, headers=self.csrf_headers)
            return status, raw

        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(lambda _: submit(payload), range(6)))
        statuses = [status for status, _ in results]
        assert set(statuses) <= {200, 201}, f"concurrent retries must replay or create, saw {statuses}"
        assert 201 in statuses, "one concurrent request must create the order"
        orders = [json_payload(raw, "concurrent body must be valid JSON")["order"] for _, raw in results]
        assert len({order["id"] for order in orders}) == 1, "every replay must return the same order id"
        assert len({order["receipt_token"] for order in orders}) == 1, "every replay must return the same receipt token"

        with MysqlClient(self.env) as mysql:
            assert mysql.query(f"SELECT COUNT(*) FROM orders WHERE idempotency_key = '{key}'") == "1", "concurrent retries must create exactly one order"

        # Same key, different payloads, racing: exactly one winner, no extra rows,
        # and every loser must be a 409 rather than a replay of the winner.
        conflict_key = "smoke-" + secrets.token_hex(8)
        first = self.checkout_payload(conflict_key, items=[{"id": "kopi-susu", "quantity": 1}])
        second = self.checkout_payload(conflict_key, items=[{"id": "kopi-susu", "quantity": 2}])

        def submit_conflict(body):
            status, _, raw = json_request(self.base + "/api/orders.php", body, headers=self.csrf_headers)
            if status in (200, 201):
                return status, json_payload(raw, "conflict body must be valid JSON")["order"]["items"][0]["quantity"]
            return status, None

        with ThreadPoolExecutor(max_workers=6) as pool:
            conflict_results = list(pool.map(lambda index: submit_conflict(first if index % 2 else second), range(6)))
        conflict_statuses = [status for status, _ in conflict_results]
        assert conflict_statuses.count(201) == 1, f"exactly one conflicting request must win, saw {conflict_statuses}"
        winner = next(quantity for status, quantity in conflict_results if status == 201)
        for status, quantity in conflict_results:
            if status == 201:
                continue
            if status == 200:
                assert quantity == winner, "a replay must carry the winning payload only"
            else:
                assert status == 409, f"losing conflicting requests must return 409, saw {conflict_statuses}"
        with MysqlClient(self.env) as mysql:
            assert mysql.query(f"SELECT COUNT(*) FROM orders WHERE idempotency_key = '{conflict_key}'") == "1", "a conflicting race must create exactly one order"


    def test_10_session_endpoint_issues_a_strict_cookie_and_csrf_token(self):
        status, headers, body = http_get(self.base + "/api/session.php")
        assert status == 200, "session GET must return HTTP 200"
        assert_api_headers(headers)
        payload = json_payload(body, "session body must be valid JSON")
        token = payload["csrf_token"]
        assert re.fullmatch(r"[0-9a-f]{64}", token), f"csrf token must be 64 lowercase hex, saw {token!r}"
        assert payload["authenticated"] is False, "a fresh session must not be authenticated"

        cookie_header = headers.get("Set-Cookie")
        assert cookie_header, "session GET must set the session cookie"
        assert cookie_header.startswith("asteria_session="), cookie_header
        assert "HttpOnly" in cookie_header, f"session cookie must be HttpOnly: {cookie_header}"
        assert "SameSite=Strict" in cookie_header, f"session cookie must be SameSite=Strict: {cookie_header}"

        cookie = cookie_header.split(";", 1)[0]
        status, _, body = http_request(self.base + "/api/session.php", headers={"cookie": cookie})
        assert status == 200, "a returning session must be accepted"
        assert json_payload(body, "session replay body must be valid JSON")["csrf_token"] == token, (
            "the same session must keep its CSRF token"
        )


    def test_11_state_changing_requests_without_the_csrf_token_are_refused(self):
        payload = self.checkout_payload("smoke-" + secrets.token_hex(8))
        with MysqlClient(self.env) as mysql:
            orders_before = int(mysql.query("SELECT COUNT(*) FROM orders"))

        for headers in ({}, {"cookie": self.csrf_cookie}, {"x-csrf-token": self.csrf_token}, {"cookie": self.csrf_cookie, "x-csrf-token": "0" * 64}):
            status, response_headers, body = json_request(
                self.base + "/api/orders.php", payload, headers=headers
            )
            assert status == 403, f"a request without the session token must be refused, saw {status}"
            assert json_payload(body, "refusal body must be valid JSON") == {"error": "Token CSRF tidak valid."}
            assert_api_headers(response_headers)

        with MysqlClient(self.env) as mysql:
            assert int(mysql.query("SELECT COUNT(*) FROM orders")) == orders_before, "refused requests must not write"


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]], verbosity=2)
