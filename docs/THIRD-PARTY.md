# Third-party notices

This file records third-party software that Asteria Cafe bundles or uses for development. Versions are pinned where the project bundles a file.

## Runtime

- Bootstrap 5.3.3 CSS, MIT License. The project uses the distribution CSS only and keeps the license notice with the vendored file.
- PHP PDO and the MySQL driver, PHP License 3.01. These are provided by the PHP runtime and are not copied into this repository.
- Oracle MySQL Community Server 8.4, GPLv2 with the additional permissions and component notices in [Oracle's licensing manual](https://downloads.mysql.com/docs/licenses/mysqld-8.4-gpl-en.pdf). It is an external local database server, not copied into this repository.
- phpMyAdmin 5.2, [GNU General Public License version 2](https://www.phpmyadmin.net/license/). It is a separate, private administration service, not a guest application dependency or a vendored application asset.

## Opt-in Rust foundation

PHP remains the default runtime during the foundation milestone. The Rust path uses these crates; the license identifiers below match their pinned, published Cargo manifests:

- `laravel-rust` 0.1.3, `MIT`.
- `axum` 0.8.9, `MIT`. Used for the JSON body extractor on the checkout handler; already present in the framework's resolved graph.
- `getrandom` 0.3.4, `MIT OR Apache-2.0`. Used for order ids and receipt tokens.
- `http-body-util` 0.1.5, `MIT`. Used to enforce the 64 KiB checkout body limit before buffering the whole payload.
- `percent-encoding` 2.3.2, `MIT OR Apache-2.0`. Used to decode the receipt id query parameter like PHP's `$_GET`.
- `serde` 1.0.229, `MIT OR Apache-2.0`.
- `serde_json` 1.0.154, `MIT OR Apache-2.0`.
- `sqlx-mysql` 0.9.1, `MIT OR Apache-2.0`. This is the MySQL driver resolved through the framework's `database-mysql` feature, not an additional direct application dependency.

The direct dependency pins are in [rust/Cargo.toml](../rust/Cargo.toml), and [rust/Cargo.lock](../rust/Cargo.lock) records the resolved dependency graph. This list covers the direct crates and MySQL driver, not every transitive crate. Cargo fetches the upstream crate sources and license files; they are not vendored into this repository. Asteria's MIT license does not replace upstream dependency licenses.

## Development

- Node.js built-in `node:test`, MIT License for Node.js.
- Playwright 1.65.1, Apache License 2.0. It is used only for local and CI browser tests. Its Chromium download is installed by the test environment and is not committed.

The project does not bundle icon fonts, stock photographs, generated portraits, or payment SDK assets.
