"""Real HTTP/PDO integration tests. Use only a disposable DB: tests delete its rows.
Run: ASTERIA_TEST_ENV=/private/test.env python3 tests/backend/integration.py
The env file must explicitly set APP_ENV=test and DB_* (no defaults).
"""
from concurrent.futures import ThreadPoolExecutor
import http.cookiejar
import json
import secrets
from typing import Any
import os
from pathlib import Path
import signal
import socket
import subprocess
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
ENV = os.environ.copy()
if os.environ.get('ASTERIA_TEST_ENV'):
    for line in Path(os.environ['ASTERIA_TEST_ENV']).read_text().splitlines():
        if line.strip() and not line.lstrip().startswith('#'):
            key, value = line.split('=', 1)
            ENV[key.strip()] = value.strip().strip('\"\'')
ENV['APP_ENV'] = ENV.get('APP_ENV', '')


class Client:
    def __init__(self):
        self.cookies = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))
        self.csrf = None

    def request(self, path, method='GET', body=None, csrf=True, extra_headers=None) -> tuple[int, Any, Any]:
        headers = {'Content-Type': 'application/json'}
        if csrf and self.csrf:
            headers['X-CSRF-Token'] = self.csrf
        headers.update(extra_headers or {})
        req = urllib.request.Request(BASE + '/api/' + path, data=json.dumps(body).encode() if body is not None else None, headers=headers, method=method)
        try:
            res = self.opener.open(req)
        except urllib.error.HTTPError as error:
            res = error
        raw = res.read()
        try:
            data = json.loads(raw)
        except ValueError:
            data = {'invalid_json': raw.decode(errors='replace')[:500]}
        status, response_headers = int(res.status), res.headers
        res.close()
        return status, data, response_headers

    def session(self):
        status, data, headers = self.request('session.php')
        if status == 200:
            self.csrf = data['csrf_token']
        return status, data, headers


class Integration(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = subprocess.Popen(['php', '-S', f'127.0.0.1:{PORT}', '-t', 'public'], cwd=ROOT, env=dict(ENV, PHP_CLI_SERVER_WORKERS='4'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        for _ in range(100):
            try:
                with socket.create_connection(('127.0.0.1', PORT), timeout=.1):
                    break
            except OSError:
                time.sleep(.05)

    @classmethod
    def tearDownClass(cls):
        os.killpg(cls.server.pid, signal.SIGTERM)
        cls.server.wait(timeout=5)

    def setUp(self):
        if self._testMethodName == 'test_00_migration_is_repeatable':
            return
        result = subprocess.run(['php', 'bin/migrate.php'], cwd=ROOT, env=ENV, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        for table in ['order_items', 'orders', 'login_attempts', 'admins']:
            self.sql('DELETE FROM ' + table)
        for item in json.loads((ROOT / 'data/menu.json').read_text()):
            self.sql("UPDATE menu SET price=" + str(item['price']) + ", available=1 WHERE id='" + item['id'] + "'")

    def admin(self):
        password = secrets.token_urlsafe(24)
        result = subprocess.run(['php', 'bin/create-admin.php', 'integration_admin'], input=password + '\n', cwd=ROOT, env=ENV, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        client = Client()
        client.session()
        status, data, _ = client.request('auth.php', 'POST', {'username': 'integration_admin', 'password': password})
        self.assertEqual(status, 200, data)
        return client

    def test_03_admin_login_rotates_session_and_logout_revokes_access(self):
        password = secrets.token_urlsafe(24)
        result = subprocess.run(['php', 'bin/create-admin.php', 'integration_admin'], input=password + '\n', cwd=ROOT, env=ENV, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        stored = self.sql("SELECT password_hash FROM admins WHERE username='integration_admin'")
        self.assertNotIn(password, stored)
        self.assertTrue(stored.startswith('$2y$') or stored.startswith('$argon2'))
        client = Client()
        client.session()
        old_cookie = next(iter(client.cookies)).value
        credentials = {'username': 'integration_admin', 'password': password}
        self.assertEqual(client.request('auth.php', 'POST', credentials, csrf=False)[0], 403)
        self.assertEqual(client.request('auth.php', 'POST', credentials)[0], 200)
        self.assertNotEqual(next(iter(client.cookies)).value, old_cookie)
        self.assertTrue(client.session()[1]['authenticated'])
        self.assertEqual(client.request('orders.php')[0], 200)
        self.assertEqual(client.request('auth.php', 'DELETE', csrf=False)[0], 403)
        self.assertEqual(client.request('auth.php', 'DELETE')[0], 200)
        self.assertFalse(client.session()[1]['authenticated'])
        self.assertEqual(client.request('orders.php')[0], 401)

    def test_04_login_throttle_is_shared_across_sessions(self):
        clients = [Client() for _ in range(6)]
        for client in clients:
            client.session()
        for client in clients[:5]:
            self.assertEqual(client.request('auth.php', 'POST', {'username': 'missing-admin', 'password': 'not-the-password'})[0], 401)
        status, data, headers = clients[5].request('auth.php', 'POST', {'username': 'another-missing', 'password': 'also-not-a-password'})
        self.assertEqual(status, 429, data)
        self.assertGreater(int(headers['Retry-After']), 0)
        self.assertGreaterEqual(int(self.sql('SELECT MAX(attempts) FROM login_attempts')), 5)

    def order(self, client=None, **changes):
        client = client or Client()
        if not client.csrf:
            client.session()
        payload = {'customer_name': 'Tamu', 'order_type': 'takeaway', 'table_number': None,
                   'items': [{'id': 'kopi-susu', 'quantity': 1}], 'idempotency_key': secrets.token_hex(16)}
        payload.update(changes)
        return client, payload, client.request('orders.php', 'POST', payload)

    def test_05_admin_status_transition_graph_and_authorization(self):
        guest, _, (_, result, _) = self.order()
        order_id = result['order']['id']
        patch = {'id': order_id, 'status': 'preparing'}
        self.assertEqual(guest.request('orders.php', 'PATCH', patch)[0], 401)
        admin = self.admin()
        self.assertEqual(admin.request('orders.php?id=' + order_id)[0], 200)
        self.assertEqual(admin.request('orders.php', 'PATCH', patch, csrf=False)[0], 403)
        for invalid in ['ready', 'completed', 'received', 'paid']:
            self.assertEqual(admin.request('orders.php', 'PATCH', {'id': order_id, 'status': invalid})[0], 409)
        for status in ['preparing', 'ready', 'completed']:
            code, data, _ = admin.request('orders.php', 'PATCH', {'id': order_id, 'status': status})
            self.assertEqual(code, 200, data)
            self.assertEqual(data['order']['status'], status)
            self.assertEqual(self.sql("SELECT status FROM orders WHERE id='" + order_id + "'"), status)
        self.assertEqual(admin.request('orders.php', 'PATCH', {'id': order_id, 'status': 'cancelled'})[0], 409)
        _, _, (_, result, _) = self.order()
        cancel_id = result['order']['id']
        self.assertEqual(admin.request('orders.php', 'PATCH', {'id': cancel_id, 'status': 'cancelled'})[0], 200)
        self.assertEqual(admin.request('orders.php', 'PATCH', {'id': cancel_id, 'status': 'preparing'})[0], 409)
        code, data, _ = admin.request('orders.php')
        self.assertEqual(code, 200)
        self.assertEqual(len(data['orders']), 2)
        self.assertEqual(len(data['orders'][0]['items']), 1)

    def test_06_admin_menu_patch_changes_future_pricing_but_not_receipts(self):
        guest, _, (_, result, _) = self.order()
        original = result['order']
        patch = {'id': 'kopi-susu', 'price': 27501, 'available': True}
        self.assertEqual(guest.request('menu.php', 'PATCH', patch)[0], 401)
        admin = self.admin()
        self.assertEqual(admin.request('menu.php', 'PATCH', patch, csrf=False)[0], 403)
        for price in [999, 1000001, 12000.5, '24000', True]:
            self.assertEqual(admin.request('menu.php', 'PATCH', dict(patch, price=price))[0], 422)
        self.assertEqual(admin.request('menu.php', 'PATCH', dict(patch, available='false'))[0], 422)
        status, data, _ = admin.request('menu.php', 'PATCH', patch)
        self.assertEqual(status, 200, data)
        self.assertEqual(self.sql("SELECT price FROM menu WHERE id='kopi-susu'"), '27501')
        result = subprocess.run(['php', 'bin/migrate.php'], cwd=ROOT, env=ENV, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(self.sql("SELECT price FROM menu WHERE id='kopi-susu'"), '27501')
        _, _, (status, receipt, _) = self.order()
        self.assertEqual(status, 201)
        self.assertEqual((receipt['order']['subtotal'], receipt['order']['tax'], receipt['order']['total']), (27501, 2750, 30251))
        self.assertEqual(guest.request('orders.php?id=' + original['id'], extra_headers={'X-Receipt-Token': original['receipt_token']})[1]['order'], original)
        self.assertEqual(admin.request('menu.php', 'PATCH', dict(patch, available=False))[0], 200)
        self.assertEqual(self.order()[2][0], 422)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM orders'), '2')

    def test_07_invalid_orders_never_write_partial_rows(self):
        client = Client()
        client.session()
        _, good, _ = self.order(client)
        self.sql('DELETE FROM order_items')
        self.sql('DELETE FROM orders')
        self.assertEqual(client.request('orders.php', 'POST', good, csrf=False)[0], 403)
        invalid = [
            {'customer_name': ''}, {'customer_name': ' '}, {'customer_name': 'é' * 81}, {'customer_name': 7},
            {'customer_name': 'bad\u0000name'}, {'order_type': 'delivery'}, {'order_type': 'dine-in'},
            {'order_type': 'dine-in', 'table_number': 0}, {'order_type': 'dine-in', 'table_number': 51},
            {'order_type': 'dine-in', 'table_number': '3'}, {'table_number': 4}, {'items': []},
            {'items': [{'id': 'kopi-susu', 'quantity': 1}] * 31}, {'items': 'kopi-susu'},
            {'items': [{'id': 'kopi-susu', 'quantity': q} for q in [1, 2]]},
            {'items': [{'id': 'missing-item', 'quantity': 1}]},
            {'idempotency_key': 'short'}, {'idempotency_key': 'x' * 129},
            {'items': [{'id': 'kopi-susu', 'quantity': 1}, {'id': 'missing-item', 'quantity': 1}]},
        ]
        invalid += [{'items': [{'id': 'kopi-susu', 'quantity': q}]} for q in [0, 21, -1, 1.5, '2', True, None]]
        for changes in invalid:
            with self.subTest(changes=changes):
                status, data, _ = client.request('orders.php', 'POST', dict(good, **changes))
                self.assertEqual(status, 422, data)
                self.assertEqual(self.sql('SELECT COUNT(*) FROM orders'), '0')
                self.assertEqual(self.sql('SELECT COUNT(*) FROM order_items'), '0')
        # Unicode code points, not UTF-8 bytes, define the name limit.
        status, data, _ = client.request('orders.php', 'POST', dict(good, customer_name='é' * 80))
        self.assertEqual(status, 201, data)

    def test_08_storage_error_rolls_back_parent_and_items(self):
        self.sql("CREATE TRIGGER integration_fail BEFORE INSERT ON order_items FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected database failure'")
        try:
            client, payload, (status, data, _) = self.order()
            self.assertEqual(status, 503, data)
            self.assertEqual(set(data), {'error'})
            self.assertNotIn('database', data['error'].lower())
            self.assertEqual(self.sql('SELECT COUNT(*) FROM orders'), '0')
            self.assertEqual(self.sql('SELECT COUNT(*) FROM order_items'), '0')
        finally:
            self.sql('DROP TRIGGER integration_fail')
        status, data, _ = client.request('orders.php', 'POST', payload)
        self.assertEqual(status, 201, data)

    def test_09_parallel_idempotency_creates_one_transaction(self):
        clients = [Client() for _ in range(8)]
        for client in clients:
            client.session()
        payload = {'customer_name': 'Concurrent', 'order_type': 'takeaway', 'table_number': None,
                   'items': [{'id': 'kopi-susu', 'quantity': 2}], 'idempotency_key': secrets.token_hex(16)}
        with ThreadPoolExecutor(max_workers=8) as pool:
            responses = list(pool.map(lambda client: client.request('orders.php', 'POST', payload), clients))
        self.assertEqual(sorted(x[0] for x in responses), [200] * 7 + [201], responses)
        ids = {x[1]['order']['id'] for x in responses}
        tokens = {x[1]['order']['receipt_token'] for x in responses}
        self.assertEqual(len(ids), 1)
        self.assertEqual(len(tokens), 1)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM orders'), '1')
        self.assertEqual(self.sql('SELECT COUNT(*) FROM order_items'), '1')

    def test_10_admin_list_does_not_silently_drop_older_orders(self):
        admin = self.admin()
        _, _, (_, data, _) = self.order()
        source_id = data['order']['id']
        for i in range(201):
            self.sql("INSERT INTO orders (id,customer_name,order_type,subtotal,tax,total,receipt_token,idempotency_key,request_hash) SELECT '" + format(i, '032x') + "',customer_name,order_type,subtotal,tax,total,receipt_token,'bulk-" + str(i) + "',request_hash FROM orders WHERE id='" + source_id + "'")
        code, data, _ = admin.request('orders.php')
        self.assertEqual(code, 200)
        self.assertEqual(len(data['orders']), 202)

    def test_11_bad_transport_and_unavailable_database_are_errors(self):
        client = Client()
        client.session()
        for raw, content_type, expected in [(b'{', 'application/json', 400), (b'[]', 'application/json', 400), (b'{}', 'text/plain', 415), (b' ' * 65537, 'application/json', 413)]:
            req = urllib.request.Request(BASE + '/api/orders.php', data=raw, method='POST', headers={'Content-Type': content_type, 'X-CSRF-Token': client.csrf})
            try:
                response = client.opener.open(req)
            except urllib.error.HTTPError as error:
                response = error
            with response:
                self.assertEqual(response.status, expected)
                self.assertEqual(set(json.loads(response.read())), {'error'})
        self.assertEqual(client.request('menu.php', 'POST', {})[0], 405)
        broken = dict(ENV, DB_PORT='1')
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            broken_port = sock.getsockname()[1]
        server = subprocess.Popen(['php', '-S', f'127.0.0.1:{broken_port}', '-t', 'public'], cwd=ROOT, env=broken, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            time.sleep(.15)
            for path in ['menu.php', 'orders.php']:
                headers = {'Content-Type': 'application/json'}
                data = None
                opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
                with opener.open(f'http://127.0.0.1:{broken_port}/api/session.php') as session:
                    token = json.loads(session.read())['csrf_token']
                headers['X-CSRF-Token'] = token
                if path == 'orders.php':
                    data = json.dumps({'customer_name': 'Tamu', 'order_type': 'takeaway', 'table_number': None, 'items': [{'id': 'kopi-susu', 'quantity': 1}], 'idempotency_key': secrets.token_hex(16)}).encode()
                req = urllib.request.Request(f'http://127.0.0.1:{broken_port}/api/' + path, data=data, headers=headers)
                try:
                    response = opener.open(req)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    self.assertEqual(response.status, 503)
                    self.assertEqual(set(json.loads(response.read())), {'error'})
        finally:
            server.terminate()
            server.wait(timeout=5)

    def test_12_cli_does_not_create_default_or_weak_credentials(self):
        for username, password in [('', ''), ('bad name', 'a-secure-password'), ('valid-admin', 'short')]:
            result = subprocess.run(['php', 'bin/create-admin.php', username], input=password + '\n', cwd=ROOT, env=ENV, capture_output=True, text=True)
            self.assertEqual(result.returncode, 1)
        self.assertEqual(self.sql('SELECT COUNT(*) FROM admins'), '0')

    def test_00_migration_is_repeatable(self):
        for _ in range(2):
            result = subprocess.run(['php', 'bin/migrate.php'], cwd=ROOT, env=ENV, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn('Migration complete', result.stdout)

    def test_02_order_persists_canonical_prices_and_private_receipt(self):
        client = Client()
        client.session()
        payload = {'customer_name': '  Tamu Café  ', 'order_type': 'dine-in', 'table_number': 3,
                   'items': [{'id': 'kopi-susu', 'quantity': 2, 'price': 1}, {'id': 'pisang', 'quantity': 1}],
                   'idempotency_key': 'integration-order-0001', 'total': 1}
        status, data, _ = client.request('orders.php', 'POST', payload)
        self.assertEqual(status, 201, data)
        order = data['order']
        self.assertEqual(order['customer_name'], 'Tamu Café')
        self.assertEqual((order['subtotal'], order['tax'], order['total']), (68000, 6800, 74800))
        self.assertEqual(order['status'], 'received')
        self.assertTrue(order['demo'])
        self.assertEqual(len(order['receipt_token']), 64)
        self.assertNotEqual(order['id'], order['receipt_token'])
        guest = Client()
        status, _, _ = guest.request('orders.php?id=' + order['id'])
        self.assertEqual(status, 403)
        status, _, _ = guest.request('orders.php?id=' + order['id'] + '&token=' + order['receipt_token'])
        self.assertEqual(status, 403)
        status, _, _ = guest.request('orders.php?id=' + order['id'], extra_headers={'X-Receipt-Token': 'wrong'})
        self.assertEqual(status, 403)
        status, receipt, _ = guest.request('orders.php?id=' + order['id'], extra_headers={'X-Receipt-Token': order['receipt_token']})
        self.assertEqual(status, 200, receipt)
        self.assertEqual(receipt['order'], order)
        status, _, _ = guest.request('orders.php')
        self.assertEqual(status, 401)
        status, duplicate, _ = client.request('orders.php', 'POST', payload)
        self.assertEqual(status, 200, duplicate)
        self.assertEqual(duplicate['order'], order)
        payload['customer_name'] = 'Nama Lain'
        self.assertEqual(client.request('orders.php', 'POST', payload)[0], 409)
        sql = "SELECT COUNT(*) FROM orders WHERE idempotency_key='integration-order-0001'"
        self.assertEqual(self.sql(sql).strip(), '1')
        self.assertEqual(self.sql("SELECT COUNT(*) FROM order_items WHERE order_id='" + order['id'] + "'").strip(), '2')

    def sql(self, sql):
        code = "require 'src/config.php'; $p=database(); $q=$p->query(" + json.dumps(sql) + "); if($q->columnCount()) echo $q->fetchColumn();"
        result = subprocess.run(['php', '-r', code], cwd=ROOT, env=ENV, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_01_session_and_seed_menu(self):
        client = Client()
        status, data, headers = client.session()
        self.assertEqual(status, 200, data)
        self.assertFalse(data['authenticated'])
        self.assertGreaterEqual(len(data['csrf_token']), 64)
        cookie = headers['Set-Cookie'].lower()
        self.assertIn('httponly', cookie)
        self.assertIn('samesite=strict', cookie)
        status, data, _ = client.request('menu.php')
        self.assertEqual(status, 200, data)
        self.assertTrue(data['demo'])
        self.assertEqual(data['tax_rate'], .1)
        self.assertTrue(12 <= len(data['items']) <= 16)
        self.assertEqual({x['category'] for x in data['items']}, {'Kopi', 'Non-kopi', 'Makanan', 'Manis'})
        self.assertTrue(all(type(x['price']) is int and type(x['available']) is bool for x in data['items']))


if __name__ == '__main__':
    if ENV.get('APP_ENV') != 'test' or not ENV.get('DB_NAME', '').startswith('asteria_test'):
        raise SystemExit('Refusing destructive integration tests: APP_ENV=test and DB_NAME=asteria_test* required')
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        PORT = sock.getsockname()[1]
    BASE = f'http://127.0.0.1:{PORT}'
    unittest.main(verbosity=2)
