# Verification record

This file records commands that have actually been run. A blank checkbox is not a pass.

## Local checks

- [x] `npm test` passed: 15 tests, 0 failures.
- [x] `npm run check` passed: repository text scan completed.
- [x] PHP syntax checks passed for `public/api`, `bin`, and `src`.
- [x] Disposable MySQL integration smoke passed: 13 tests, 0 failures.
- [x] Browser order smoke passed against PHP and MariaDB: the server returned a demo receipt with the canonical total. The bearer token was sent in `X-Receipt-Token`, not in the page or API URL.
- [x] Responsive checks passed in Playwright at 320, 390, 768, 1024 and 1440 CSS pixels.
- [x] Keyboard checkout and admin paths passed in Playwright.
- [x] No non-essential motion is shipped, so the reduced-motion preference has no animated path to disable.
- [x] Staged Gitleaks scan passed with no findings. The repository's focused Semgrep rules scanned the JavaScript and Python source/test files with no findings; those rules do not cover PHP.

## Browser smoke checklist

Record the observed result for each item before delivery:

- [x] Home navigation reaches real pages.
- [x] Menu loading, empty and error states are understandable.
- [x] Category and search controls change the menu.
- [x] Add, remove and quantity controls update integer totals.
- [x] Checkout validation identifies the first invalid field.
- [x] A valid demo order returns a server receipt.
- [x] Refreshing the receipt still reads the submitted order.
- [x] A guessed receipt ID without its token is denied. The API rejects a token supplied in the query string.
- [x] Admin login, order status and menu update enforce the session boundary.
- [x] Mobile navigation, focus rings and tap targets remain usable.

Screenshots in `docs/screenshots/` are genuine local captures with disposable test data. The automated image-review service was unavailable, so no manual visual approval is claimed.

## Known test data

The menu seed is demonstration content. Do not describe it as customer demand or a live business menu.
