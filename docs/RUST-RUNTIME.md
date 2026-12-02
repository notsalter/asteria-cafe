# Laravel Rust foundation runtime

This is an opt-in development runtime for the first Rust foundation milestone. The existing PHP application remains the default; this guide does not configure deployment, migrate production data, or replace the PHP workflow.

## Requirements

- Linux with Docker Engine and Docker Compose v2.
- Host Python 3 for safely staging the MySQL client library archive during smoke; no third-party Python packages are required.
- Network access for the first Rust check so Cargo and rustup can retrieve locked crate sources and the pinned Rust 1.99.1 components.
- The project files `rust/`, `data/menu.json`, and the committed `rust/Cargo.lock`.

The wrapper uses the official multi-architecture `rust:1.99-slim` image pinned to index digest `sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7`. It verifies compiler 1.99.1, installs rustfmt and Clippy inside the restricted container, and keeps Cargo/Rustup caches and build output under ignored `.local/`. The process smoke uses official Python 3.14 on Debian 13, pinned to index digest `sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604`, so the executable runs against the same Debian release as the Rust toolchain image. Docker selects the matching architecture manifest.

The Rust build container is limited to two CPUs and 6 GiB of memory, drops all capabilities, enables `no-new-privileges`, has a read-only root filesystem, and runs as the calling host UID/GID. It mounts the Rust source read-only, only `data/menu.json` read-only, and private cache/output directories. It does not mount the repository root, `.git`, local credentials, or the Docker socket. The smoke container is similarly restricted and sees only a temporary private copy of the smoke script, binary, menu seed, and the exact supplied private environment file. Its host network access is needed for the existing loopback-only MySQL endpoint.

## Build and test

From the repository root:

```sh
scripts/rust-check.sh check
```

This runs, in order, `cargo fmt --check`, `cargo test --locked`, `cargo clippy --locked --all-targets -- -D warnings`, and `cargo build --locked` in the pinned container. Rustup downloads its exact 1.99.1 toolchain with the required components into `.local/rust-rustup`; Cargo data goes in `.local/rust-cargo`; the executable is written to `.local/rust-target/debug/asteria-cafe-rust`.

The foundation currently has no Rust unit tests. `cargo test --locked` is still run as a stable regression gate; it is not evidence of database or HTTP behavior. The process-level smoke below is the actual MySQL/HTTP check.

## Actual MySQL and HTTP smoke

Start the isolated Oracle MySQL 8.4 stack described in [RUST-SETUP.md](RUST-SETUP.md):

```sh
scripts/rust-db.sh up
scripts/rust-check.sh check
scripts/rust-check.sh smoke .local/rust.env
```

The database helper creates a project-specific local schema at `127.0.0.1:13370` and writes its connection details to ignored, mode-0600 `.local/rust.env`. The smoke helper accepts a private environment file stored under `.local/`, never prints its contents, and passes only that file into the process test. For the helper-created `asteria_rust` schema, it enables the smoke test's explicit project-database guard only for that exact env-file path; other non-test database names remain rejected. The smoke migrates and seeds twice, starts the compiled server, checks `/up`, and compares the JSON menu endpoint `/api/menu.php` against all 14 entries in `data/menu.json`. It stops only the smoke server it started and removes its temporary private input directory.

The local database volume is persistent across `scripts/rust-db.sh down` and `up`; do not remove it to reset a test. This foundation smoke is for the disposable project-local database, never production.

## Run the foundation server manually

After `check` and `scripts/rust-db.sh up`, load the private connection file without printing it, apply the migration and seed, then launch the server:

```sh
set -a
. .local/rust.env
set +a

APP_ENV=local .local/rust-target/debug/asteria-cafe-rust migrate
APP_ENV=local .local/rust-target/debug/asteria-cafe-rust db:seed
APP_ENV=local SERVER_HOST=127.0.0.1 SERVER_PORT=8081 \
  .local/rust-target/debug/asteria-cafe-rust
```

Then use `http://127.0.0.1:8081/up` and `http://127.0.0.1:8081/api/menu.php`. Stop the server with Ctrl-C. The existing PHP app and its verification workflow are unchanged; passing these Rust checks does not make Rust the default runtime or imply a deployment.

## GitHub Actions

`.github/workflows/rust.yml` is additive and runs on pushes and pull requests targeting `main`; `.github/workflows/verify.yml` is unchanged. The Rust job has only `contents: read`, checks out with a full action commit SHA, runs the same wrapper checks, then starts a disposable official MySQL 8.4 container pinned to index digest `sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00`. It creates per-run 256-bit random database/root passwords in mode-0600 ignored files, exercises the same process smoke against an `asteria_test_ci` database, and removes only its own container and credentials on exit. No repository secrets or production credentials are used.
