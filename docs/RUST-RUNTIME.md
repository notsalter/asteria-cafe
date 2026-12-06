# Laravel Rust foundation runtime

This is the repository's runtime. The PHP application was deleted after the retirement gate; only this runtime and its data remain. This guide does not configure deployment or migrate production data.

## Requirements

- Linux with Docker Engine and Docker Compose v2.
- Node.js 20 or newer with the repository's Playwright dev dependency and its Chromium build, which only the browser-parity script needs.
- Host Python 3 for safely staging the MySQL client library archive during smoke; no third-party Python packages are required.
- Network access for the first Rust check so Cargo and rustup can retrieve locked crate sources and the pinned Rust 1.99.1 components.
- The project files `rust/`, `data/menu.json`, and the committed `rust/Cargo.lock`.

The wrapper uses the official multi-architecture `rust:1.99-slim` image pinned to index digest `sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7`. It verifies compiler 1.99.1, installs rustfmt and Clippy inside the restricted container, and keeps Cargo/Rustup caches and build output under ignored `.local/`. The process smoke uses official Python 3.14 on Debian 13, pinned to index digest `sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604`, so the executable runs against the same Debian release as the Rust toolchain image. Docker selects the matching architecture manifest.

The Rust build container is limited to two CPUs and 6 GiB of memory, drops all capabilities, enables `no-new-privileges`, has a read-only root filesystem, and runs as the calling host UID/GID. It mounts the Rust source read-only, only `data/menu.json` read-only, and private cache/output directories. It does not mount the repository root, `.git`, local credentials, or the Docker socket. The smoke container is similarly restricted and sees only a temporary private copy of the smoke script, binary, menu seed, the public pages, the staged MySQL client and the exact supplied private environment file. Its host network access is needed for the existing loopback-only MySQL endpoint.

## Build and test

From the repository root:

```sh
scripts/rust-check.sh check
```

This runs, in order, `cargo fmt --check`, `cargo test --locked`, `cargo clippy --locked --all-targets -- -D warnings`, and `cargo build --locked` in the pinned container. Rustup downloads its exact 1.99.1 toolchain with the required components into `.local/rust-rustup`; Cargo data goes in `.local/rust-cargo`; the executable is written to `.local/rust-target/debug/asteria-cafe-rust`.

The checkout validator, canonical fingerprint and tax rounding have 12 Rust unit tests. `cargo test --locked` runs them together with the stable regression gate; it is still not evidence of database or HTTP behavior, and no Rust unit tests cover the HTTP path. The process-level smoke below is the actual MySQL/HTTP check.

## Actual MySQL and HTTP smoke

Start the isolated Oracle MySQL 8.4 stack described in [RUST-SETUP.md](RUST-SETUP.md):

```sh
scripts/rust-db.sh up
scripts/rust-check.sh check
scripts/rust-check.sh smoke .local/rust.env
```

The database helper creates a project-specific local schema at `127.0.0.1:13370` and writes its connection details to ignored, mode-0600 `.local/rust.env`. The smoke helper accepts a private environment file stored under `.local/`, never prints its contents, and passes only that file into the process test. For the helper-created `asteria_rust` schema, it enables the smoke test's explicit project-database guard only when the staged env file and `.local/mysql.env` parse to the same helper-generated credential pair; other non-test database names remain rejected. The smoke migrates and seeds twice, starts the compiled server, checks `/up`, compares the JSON menu endpoint `/api/menu.php` against all 14 entries in `data/menu.json`, and exercises the guest checkout contract: creation with server prices, idempotent replay, key conflict, receipt lookup with and without the bearer header, validation errors, an unavailable item, an injected write failure that must roll back, and six concurrent identical requests that must create exactly one order. It stops only the smoke server it starts and removes its temporary private input directory.

## Guest checkout endpoints

`POST /api/orders.php` accepts an `application/json` object with `customer_name`, `order_type` (`dine-in` or `takeaway`), an optional `table_number` for dine-in, an `idempotency_key` of 16–128 URL-safe characters, and 1–30 line items with distinct menu ids and integer quantities from 1 to 20. Prices come from the database; client-supplied prices are ignored. Totals use the retired PHP contract's tax rounding (`intdiv(subtotal + 5, 10)`). A repeated identical request returns the original order; reusing the key with a different payload returns 409.

`GET /api/orders.php?id=<32 hex>` returns the private order view; guests must send `X-Receipt-Token: <64 hex>`, while an authenticated admin may read any order without it. Wrong or missing tokens and unknown order ids are refused with 403; the retired PHP contract checks the token before the id shape, so a malformed id returns 404 only when a valid token is supplied and 403 otherwise. Guest listing without an id returns 401, and unsupported methods return the JSON 405 contract with `Allow: GET, POST, PATCH`.

Checkout bodies are limited to 64 KiB and just-over-limit bodies receive the JSON 413 contract; bodies beyond the framework's 2 MiB transport cap are refused by the transport layer before the handler runs. CORS is disabled, so the API answers same-origin requests only, like the retired PHP application. State-changing requests require the session's CSRF token in `X-CSRF-Token`; `GET /api/session.php` issues a 64-character lowercase-hex token and the `asteria_session` cookie (`HttpOnly`, `SameSite=Strict`), and a missing or wrong token returns 403 `Token CSRF tidak valid.`.

The Rust schema stores a canonical-JSON request fingerprint rather than the PHP `request_hash`, so orders created by the PHP runtime are not replayable by the Rust runtime; never point the Rust runtime at the PHP schema. The orders migration uses `IF NOT EXISTS` so a partially applied migration is rerunnable, which also means an incompatible pre-existing table is not detected at migration time; checkout fails closed instead.

Admin login is `POST /api/auth.php` with `username` and `password`; it verifies the same bcrypt hashes the PHP runtime stores, counts five failed attempts per hashed client address in a 900-second window before answering 429 with `Retry-After`, rotates the session id on success, and stores `admin_id`, its `admin_epoch` and `last_seen`. `DELETE /api/auth.php` invalidates the session, and `GET /api/session.php` reports `authenticated` while the session is under thirty idle minutes. The `admins` table is created by migration but never seeded by the runtime.

## Pages and browser parity

Set `APP_BASE_PATH` to the repository root and the runtime serves the existing pages (`/`, `/menu.html`, `/cart.html`, `/receipt.html`, `/admin.html`, `/assets/...`) from `public/` on the same origin as `/api/*`, so the unchanged frontend runs against Rust without a proxy. Only canonical request paths are served: a doubled slash, `/./`, a percent-encoded separator or a dotfile segment is refused before the static fallback, so `public/api` is never served as source — only the four routed `/api` endpoints answer, and PHP, backup, SQL, log, env and swap extensions are refused — and the runtime refuses to start when the resolved `public` contains a symlink, including when `APP_BASE_PATH` comes from a `.env` file. `scripts/rust-disposable-smoke.py` runs the process smoke against disposable MySQL, and `scripts/rust-browser-parity.py` migrates a disposable database, serves the real pages and drives Chromium through menu → cart → checkout → receipt, writing screenshots under the private `.local/browser-parity` directory. Screenshots are evidence artifacts, not a human visual sign-off.

## Parity status

Verified against the retired PHP contract on the Rust runtime: menu payload and ordering; guest checkout validation, server pricing, 10% tax rounding, immutable snapshots, idempotent replay, conflicting reuse (409), race recovery, rollback and unavailable-database refusal; private receipts with the token-before-id ordering; CSRF on every non-GET request; admin login against existing bcrypt hashes, throttling, rotation, sliding expiry and logout; the admin queue with the allowlisted transitions; menu price/availability edits; and the pages themselves served from the same origin.

Browser evidence: `scripts/rust-browser-parity.py` drives Chromium through the guest journey and the admin journey (guest denial, login, queue, one transition, a refused transition, a menu edit that survives reload, logout revocation), on both the guest menu page and the admin page at 390×844 with zero horizontal overflow, plus a keyboard-driven cart form (the menu item is added by click) that submits with Enter and ends on a receipt whose customer, line and server total are asserted. Screenshots land in `.local/browser-parity`.

Not proven here, and honestly recorded: a human visual comparison of the pages (screenshots are artifacts, not sign-off), the owner's visual sign-off of the pages, and any deployment or production data migration, which are out of scope.

## Serving the default runtime

```sh
scripts/rust-db.sh up
scripts/rust-check.sh check
scripts/rust-serve.sh --prepare
scripts/rust-serve.sh          # http://127.0.0.1:8080, or PORT=8081 …
```

`scripts/rust-serve.sh` runs the built binary in the same restricted container as the checks: read-only root, dropped capabilities, `no-new-privileges`, the private environment file passed with `--env-file`, and the page tree mounted read-only. It never prints credentials. When the runtime sits behind a reverse proxy or a tunnel that terminates TLS, pass the public origin with `APP_URL_OVERRIDE` (for example `APP_URL_OVERRIDE=https://host:port scripts/rust-serve.sh`); the runtime rejects a `Host` header that does not match its configured origin with a 400.

The local database volume is persistent across `scripts/rust-db.sh down` and `up`; do not remove it to reset a test. This foundation smoke is for the disposable project-local database, never production.

## Run the foundation server manually

After `check` and `scripts/rust-db.sh up`, apply the migration and seed, then launch the server:

```sh
scripts/rust-serve.sh --prepare     # migrate and seed once
PORT=8081 scripts/rust-serve.sh     # serve
```

Administrator provisioning is native too. `scripts/rust-serve.sh --admin <username>` runs `admin:create` inside the same restricted container with the password prompt attached to your terminal, and `--admin <username> --password-file <file>` reads a mode-0600 file for scripted provisioning; the database URL arrives by `--env-file` and never enters your shell. The command enforces 3-80 characters of `A-Z a-z 0-9 _ . -` for the user name and 12-72 bytes for the password, exits non-zero when either is refused, and upserts an existing user name. A reset bumps `admins.session_epoch`, so sessions opened with the old password stop authenticating immediately. If you must run the binary directly, scope the connection string to that single command instead of exporting it; sourcing `.local/rust.env` into an interactive shell leaves `DATABASE_URL`, including the database password, in the environment of every later command. `scripts/rust-serve.sh` and `scripts/rust-serve.sh --admin` already pass the file safely.

Then use `http://127.0.0.1:8081/up` and `http://127.0.0.1:8081/api/menu.php`. Stop the server with Ctrl-C. Rust is the runtime; this manual path is for debugging and does not imply a deployment.

## UI preview without the runtime

`npm run preview` serves `public/` on `http://127.0.0.1:5173` and forwards `/api/*` to a running runtime, so HTML, CSS and JavaScript can be edited and reviewed without building Rust or starting MySQL. The default upstream is the deployed instance; point it elsewhere with `ASTERIA_API_BASE=http://127.0.0.1:8080 npm run preview`. Checkout writes go to that database, so use the deployed demo only for UI checks you are happy to leave as data.

## Container deployment

`Dockerfile` builds the runtime in a pinned Rust stage and ships it on `debian:trixie-slim` as an unprivileged user (UID 10001) listening on `0.0.0.0:8080`. The entrypoint runs `migrate --force` and `db:seed --force` before serving, so a fresh database is created, migrated and seeded on first boot; `db:seed` is idempotent. Set `DATABASE_URL`, `APP_KEY` (base64, 32 bytes), `APP_URL` (the public origin) and optionally `APP_ENV`; the image already sets `APP_DEBUG=false` and `APP_BASE_PATH=/app`.

```sh
docker build -t asteria-cafe .
docker run -d --name asteria -p 8080:8080 \
  -e DATABASE_URL="mysql://user:password@host:3306/asteria" \
  -e APP_KEY="base64:..." \
  -e APP_URL="http://127.0.0.1:8080" \
  asteria-cafe
```

The health check probes `/up`, which answers without touching the database.

## GitHub Actions

`.github/workflows/rust.yml` is additive and runs on pushes and pull requests targeting `main`; `.github/workflows/verify.yml` runs the repository and JavaScript checks only, with no database service since the PHP harness was retired. The Rust job has only `contents: read`, checks out with a full action commit SHA, runs the same wrapper checks, then starts a disposable official MySQL 8.4 container pinned to index digest `sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00`. It creates per-run 256-bit random database/root passwords in mode-0600 ignored files, exercises the same process smoke against an `asteria_test_ci` database, and removes only its own container and credentials on exit. No repository secrets or production credentials are used.
