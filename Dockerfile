# Build the Laravel Rust runtime and ship it as a small, non-root image.
FROM rust:1.99-slim AS build

WORKDIR /src

# The framework's database driver links libssl and needs pkg-config at build time.
RUN apt-get update \
    && apt-get install -y --no-install-recommends pkg-config libssl-dev \
    && rm -rf /var/lib/apt/lists/*

COPY rust/Cargo.toml rust/Cargo.lock ./rust/
COPY rust ./rust
COPY data ./data

RUN cargo build --release --locked --manifest-path rust/Cargo.toml

FROM debian:trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --home /app app

WORKDIR /app

COPY --from=build /src/rust/target/release/asteria-cafe-rust /app/bin/asteria-cafe-rust
COPY public /app/public
COPY data /app/data
COPY docker/entrypoint.sh /app/entrypoint.sh

RUN chmod 0555 /app/entrypoint.sh && chown -R app:app /app

ENV APP_ENV=production \
    APP_DEBUG=false \
    APP_BASE_PATH=/app \
    SERVER_HOST=0.0.0.0 \
    SERVER_PORT=8080

EXPOSE 8080
USER 10001

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD curl -fsS http://127.0.0.1:8080/up || exit 1

ENTRYPOINT ["/app/entrypoint.sh"]
