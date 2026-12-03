# Local setup (historical PHP runtime)

> Historical: the runtime is Laravel Rust. See [RUST-SETUP.md](RUST-SETUP.md) and [RUST-RUNTIME.md](RUST-RUNTIME.md) for the current setup; these PHP steps are kept for reference.

These steps are for a clean checkout. They use local or disposable services only.

## Requirements

- PHP 8.3 or newer with PDO MySQL.
- MySQL 8 or MariaDB 10.6 or newer.
- Node.js 20 or newer.

## Configure

```sh
cp .env.example .env
```

Set the database host, port, name, user and password in `.env`. Keep this file untracked. The application must refuse to start with missing database settings instead of falling back to a different database.

## Prepare the database

Run the schema and seed command:

```sh
php bin/migrate.php
```

## Create an admin account

No administrator account is bundled. Choose a local username and pass it as the command argument. The script prompts for a password without echoing it:

```sh
php bin/create-admin.php your-admin-name
```

Use a password of 12 to 72 bytes. Do not put it in shell history or documentation. The CLI command stores only a password hash.

## Run

```sh
php -S 127.0.0.1:8080 -t public
```

Visit <http://127.0.0.1:8080/>. The frontend expects the same origin for API requests and session cookies.

## Demo privacy boundary

The checkout is intentionally local and demonstrative. It stores only the submitted demo order needed to show the receipt and admin queue. It does not send payment requests or present a demo status as a paid status.
