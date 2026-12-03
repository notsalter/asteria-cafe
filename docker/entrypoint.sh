#!/bin/sh
# Apply migrations before serving, waiting for the database to accept connections,
# then hand the process to the runtime so it receives signals directly.
set -eu

bin=/app/bin/asteria-cafe-rust
attempt=0

until "$bin" migrate --force; do
    attempt=$((attempt + 1))
    if [ "$attempt" -ge 40 ]; then
        echo "database did not accept migrations after 40 attempts" >&2
        exit 1
    fi
    sleep 3
done

"$bin" db:seed --force
exec "$bin"
