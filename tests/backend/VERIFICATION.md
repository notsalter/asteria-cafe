# Backend verification

## Executed environment

- Host PHP 8.5.4 CLI with PDO MySQL and mbstring; code requires PHP 8.3+ and mbstring.
- MariaDB 11.8.9, InnoDB, disposable container `asteria-backend-integration`, published only at `127.0.0.1:13369`.
- Generated credentials are in ignored `tests/backend/.env.verify.local`, mode 0600. No application administrator or password is seeded. Tests generate random temporary administrator passwords.
- No compromised repository, source, assets, history, or endpoints were accessed.

## Test-first evidence

The following feature commands were executed before their implementation, then rerun green with the growing full suite:

| Slice | Red command (prefix environment as below) | Observed failure |
|---|---|---|
| Session/menu | `python3 tests/backend/integration.py Integration.test_01_session_and_seed_menu` | session endpoint 404, expected 200 |
| Migration | `python3 tests/backend/integration.py Integration.test_00_migration_is_repeatable` | `Could not open input file: bin/migrate.php` |
| Persisted order and private receipt | `python3 tests/backend/integration.py Integration.test_02_order_persists_canonical_prices_and_private_receipt` | orders endpoint 404, expected 201 |
| Admin login/logout | `python3 tests/backend/integration.py Integration.test_03_admin_login_rotates_session_and_logout_revokes_access` | `Could not open input file: bin/create-admin.php` |
| Shared login throttling | `python3 tests/backend/integration.py Integration.test_04_login_throttle_is_shared_across_sessions` | sixth failed login 401, expected 429 |
| Transition graph | `python3 tests/backend/integration.py Integration.test_05_admin_status_transition_graph_and_authorization` | PATCH 405, expected authenticated boundary 401 |
| Menu patch | `python3 tests/backend/integration.py Integration.test_06_admin_menu_patch_changes_future_pricing_but_not_receipts` | PATCH 405, expected authenticated boundary 401 |
| Complete admin list | `python3 tests/backend/integration.py Integration.test_10_admin_list_does_not_silently_drop_older_orders` | 200 orders returned, expected 202; removed silent LIMIT |

Initial missing-endpoint checks used `APP_ENV=test DB_NAME=asteria_test`. Database-backed checks initially used `ASTERIA_TEST_ENV=tests/backend/.env.test.local`; after port steering the complete suite was reverified on the separate 13369 instance below. The existing 13367 container was not stopped or removed.

Additional boundary/regression tests were added after the core feature tests: strict quantities/Unicode names/row limits, injected database-trigger failure and rollback, unavailable database, malformed JSON/content-type/body size, concurrent duplicate requests from eight sessions, CLI credential refusal. Those checks passed immediately because the vertical slice implementations already enforced these invariants; no fabricated red is claimed for them.

## Final executed commands and results

```sh
ASTERIA_TEST_ENV=tests/backend/.env.verify.local python3 -W error tests/backend/integration.py
```

Result: **13 tests, 14.622 seconds, OK**. HTTP requests exercise a four-worker real PHP server. Persistence assertions open independent real PDO connections. The rollback test uses a temporary MariaDB trigger that fails order-item insertion, verifies zero parent/item rows, removes the trigger, and proves retry creates the order. Eight parallel duplicate POSTs return one 201 and seven 200 responses, with one persisted order/item and one private token. No SQLite, mock PDO, fake success, or local-storage backend is used.

```sh
python3 -c "from pathlib import Path; import subprocess; paths=[p for d in ['src','bin','public/api'] for p in Path(d).glob('*.php')]; results=[subprocess.run(['php','-l',str(p)]) for p in paths]; raise SystemExit(any(p.returncode for p in results))"
```

Result: all nine PHP files reported no syntax errors.

## Reproduction and operational boundaries

Run tests only with a separate disposable database. Set `APP_ENV=test` and `DB_NAME=asteria_test*`; the runner refuses otherwise. It deletes order/item/admin/login-attempt rows and resets menu values before each test. It requires a DB user with CREATE TABLE/TRIGGER permissions for schema and fault-injection assertions. Do not point it at the normal development database.

Normal setup: export DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD or select a private file with `ASTERIA_ENV_FILE`; run `php bin/migrate.php`; then `php bin/create-admin.php USERNAME` and supply a 12–72-byte password via stdin (interactive input is hidden). Rerunning migration preserves stored menu price/availability edits. No default administrator exists.

For a local browser check against the verified database:

```sh
ASTERIA_ENV_FILE="$PWD/tests/backend/.env.verify.local" php -S 127.0.0.1:8080 -t public
```

HTTPS must be terminated correctly for Secure session cookies; forwarded headers are deliberately not trusted. Login throttling uses REMOTE_ADDR (five failures per 15 minutes), so reverse-proxy/NAT deployments need an explicit trusted-proxy policy. Admin list is intentionally complete per the current API contract; pagination and data retention are future production work. The receipt token is a bearer secret stored with the order to support repeat responses; database operators must treat order records as private. No deployment, real payment, or browser/frontend verification is claimed here.
