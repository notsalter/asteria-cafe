# Browser verification

## Automated coverage

Run `npm ci` followed by `npm test`. The latest full run passed **57 tests with no failures or skips** using Node.js 26.12.1, Playwright 1.65.1, and Chromium 159.0.8154.6.

The browser suite covers menu search and categories, cart persistence and integer totals, checkout retry/idempotency, private receipt loading and retry, admin UI interactions, loading/empty/error states, hostile menu text rendered as text, working navigation, keyboard focus, touch targets, and all seven pages at 320, 390, 768, 1024, and 1440 CSS pixels. Populated checkout also reflows at 200% text size. API fixtures back the UI tests except the live smoke below.

The receipt regression test verifies that the bearer token stays in session storage and is sent in the `X-Receipt-Token` header, never in the page or API URL. A guessed order ID remains inaccessible without the header.

## Live Rust/MySQL checkout and admin journeys

`scripts/rust-browser-parity.py` starts a disposable Oracle MySQL 8.4 instance, migrates and seeds it, serves the Laravel Rust binary against it, and drives Chromium through the guest checkout and the admin queue with `tests/frontend/live-checkout.mjs` and `tests/frontend/live-admin.mjs`. Every page is also measured at 390×844 and 1440×900 for horizontal overflow.

```sh
python3 scripts/rust-browser-parity.py
```

Latest result: **PASS** for both journeys. A real browser loaded the server menu, added an item, submitted checkout with the CSRF session, opened the receipt, and read the saved order using the receipt header; an administrator signed in, changed an order's status and persisted a menu edit. The server-calculated total was 30,800 IDR including demo tax. The page and API URLs did not contain the receipt token. The response was explicitly marked as a demo order. No browser-console errors or failed requests occurred, and the disposable stack was removed after the run. No production database was contacted.

## Screenshots and limits

`tests/frontend/evidence/` is ignored by Git and contains local review captures. Three representative screenshots are committed under `docs/screenshots/`; they show the local app with test data. The image-analysis service rejected screenshot review, so the screenshots have not received manual visual approval. DOM geometry and responsive behavior were tested, but no Lighthouse score, WCAG conformance claim, or real-user test is claimed.
