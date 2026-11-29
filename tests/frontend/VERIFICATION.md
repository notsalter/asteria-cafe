# Browser verification

## Automated coverage

Run `npm ci` followed by `npm test`. The latest full run passed **15 tests with no failures or skips** using Node.js 26.12.1, Playwright 1.65.1, and Chromium 159.0.8154.6.

The browser suite covers menu search and categories, cart persistence and integer totals, checkout retry/idempotency, private receipt loading and retry, admin UI interactions, loading/empty/error states, hostile menu text rendered as text, working navigation, keyboard focus, touch targets, and all seven pages at 320, 390, 768, 1024, and 1440 CSS pixels. Populated checkout also reflows at 200% text size. API fixtures back the UI tests except the live PHP/MySQL smoke below.

The receipt regression test verifies that the bearer token stays in session storage and is sent in the `X-Receipt-Token` header, never in the page or API URL. A guessed order ID remains inaccessible without the header.

## Live PHP/MySQL checkout

This smoke uses a disposable database only. Supply a private test environment file with `APP_ENV=test` and a database name beginning with `asteria_test`:

```sh
ASTERIA_ENV_FILE=/path/to/private-test.env php -S 127.0.0.1:18779 -t public
ASTERIA_BASE_URL=http://127.0.0.1:18779 \
SCREENSHOT_DIR=tests/frontend/evidence node tests/frontend/live-checkout.mjs
```

Latest result: **PASS**. A real browser loaded the server menu, added an item, submitted checkout with the CSRF session, opened the receipt, and read the saved order from MariaDB using the receipt header. The server-calculated total was 30,800 IDR including demo tax. The page and API URLs did not contain the receipt token. The response was explicitly marked as a demo order. No browser-console errors or failed requests occurred. The temporary PHP server was stopped after the run. No production database was contacted.

## Screenshots and limits

`tests/frontend/evidence/` is ignored by Git and contains local review captures. Three representative screenshots are committed under `docs/screenshots/`; they show the local app with test data. The image-analysis service rejected screenshot review, so the screenshots have not received manual visual approval. DOM geometry and responsive behavior were tested, but no Lighthouse score, WCAG conformance claim, or real-user test is claimed.
