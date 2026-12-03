# Rust foundation local database

This isolated development stack backs the default Laravel Rust runtime. It does not use the retired PHP application or its schema. It uses Oracle MySQL Community Server 8.4, not MariaDB, PostgreSQL, or SQLite. Nothing here is production data or a production deployment.

If an older checkout of this project ever ran the retired PHP stack, its `asteria-cafe` compose project leaves a MariaDB container and volume behind. That stack is unused: stop it with `docker rm -f asteria-cafe-database-1` and remove its volume with `docker volume rm asteria-cafe_asteria-cafe-db`. Do not point the Rust runtime at that database; its schema differs.

## Requirements

- Docker Engine and Docker Compose v2
- Python 3 (only used to generate local random credentials)

The Compose file pins the official MySQL and phpMyAdmin multi-architecture OCI index digests. Docker selects the matching architecture-specific image manifest; the verified ARM64 child digests match the images tested on the current ARM64 host. This keeps clean ARM64 and AMD64 checkouts reproducible without changing the service versions or the tested ARM64 image bytes. Do not replace these with floating-tag-only image pulls.

## Start and connect

From the repository root:

```sh
scripts/rust-db.sh up
scripts/rust-db.sh status
scripts/rust-db.sh env
scripts/rust-serve.sh --prepare
scripts/rust-serve.sh
```

The helper creates random credentials in `.local/mysql.env` and a backend connection file in `.local/rust.env`. Both files are mode `0600`; `.local/` is gitignored. The helper prints paths and service state only, never credential contents. Do not pass secrets through command-line arguments or print `docker compose config` output.

For a host process, pass the private file to the one command that needs it instead of exporting it; sourcing it into an interactive shell leaves `DATABASE_URL`, including the database password, in every later command:

```sh
docker run --rm --network=host --env-file .local/rust.env …
```

It sets `DATABASE_URL` to the local MySQL endpoint at `127.0.0.1:13370`. A backend container launched with `--network host` can use this same private file and loopback address; pass it using the container runtime's env-file option, not as command arguments or logged output. Container-to-container database access uses the Compose service hostname `mysql` on the stack's private default network and port 3306 (construct that URL privately if the backend is run on that network).

MySQL listens on host loopback only at `127.0.0.1:13370`. phpMyAdmin is available at <http://127.0.0.1:18085/> and is also loopback-only. It uses cookie authentication: enter the app-scoped database username and password from the ignored credential file in the login form when needed. The admin UI is configured to target only the `mysql` service and arbitrary hosts are disabled; root is not the application user.

## Stop and persistence

```sh
scripts/rust-db.sh down
scripts/rust-db.sh up
```

`down` stops and removes only this Compose project's containers/network. It does not remove the named `asteria-rust-mysql-data` volume. Never append `-v` or manually remove the volume unless deliberately resetting this disposable database with explicit authorization.

## Verify

The infrastructure contract tests run with:

```sh
node --test tests/infrastructure/rust-stack.test.js
```

The test suite checks digest-pinned images, local-only ports, the absence of embedded phpMyAdmin credentials, private file guidance and ignored Rust build output. After startup, independently verify the actual database reports MySQL 8.4 and the host bindings are loopback-only; the helper intentionally does not emit passwords.
