# Architecture

Asteria Cafe is a multipage site. Pages stay simple HTML documents. Vanilla JavaScript owns browser state and calls same-origin `/api/*` endpoints. The Laravel Rust runtime validates every mutation and owns prices, totals, authentication, CSRF and database writes. The same paths and contracts were implemented by the retired PHP runtime; the PHP sources remain as reference.

## Request path

1. `public/menu.html` loads the canonical menu from `public/api/menu.php`.
2. `public/assets/cart-core.js` keeps item IDs and quantities in local storage. It never treats browser prices as authoritative.
3. `public/cart.html` displays the cart and sends the checkout form to `public/api/orders.php`.
4. The API loads current available prices, calculates integer rupiah totals, and writes `orders` plus `order_items` in one transaction.
5. `public/receipt.html` reads the returned receipt token from session storage and sends it in the `X-Receipt-Token` header when requesting that one order. URLs contain the order ID only, so the bearer token does not enter browser history or routine access logs. An ID alone cannot expose a receipt.
6. `public/admin.html` uses the session login boundary to view orders and update allowed statuses or menu records.

## Storage boundary

The database has separate order and order item rows. Money is stored as integer rupiah. The request's idempotency key is unique per order and a repeated identical request returns the original order instead of creating a second one. A failed multi-table write rolls back.

The browser may hold cart data, but it cannot choose a price, total, order status, admin identity, or receipt authorization.

## Deliberate limits

There is no real payment call, delivery service, customer account, or production deployment in this release. A demo order status is `received`, not `paid`.
