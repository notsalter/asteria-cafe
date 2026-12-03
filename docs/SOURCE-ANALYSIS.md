# Original workflow and migration parity

## Reference and inspection limits

Reference: [JuliaDinda21/Chill-Cafe-Website](https://github.com/JuliaDinda21/Chill-Cafe-Website), Git revision `63bb1ca12a45893ae0d8bb78b057dd79388b36bf`. The clone was created without a checkout. Inspection used Git objects, not execution of its application, editor tasks, workflows, dependencies or payment endpoints. No original source, assets, credentials or history are imported into Asteria.

The baseline this rewrite started from is the PHP commit `8e6389f7945781c47daa03f0714968f89243099b`. The Rust replacement preserves that clean implementation's trust boundaries rather than reproducing the original's unsafe behavior.

## Core workflow

| Stage | Original behavior and file evidence | Replacement contract |
| --- | --- | --- |
| Browse | `Html-files/MenuAPI.js:4-11,65-153` combines six categories, external meal/drink APIs and name-based local price lookups. | Serve stable menu IDs, availability and canonical integer IDR prices from MySQL. Keep Asteria's existing categories/search and UI. |
| Cart | `cart.js:12-26,133-152,200-208,285-315` stores browser-supplied item data and calculates a 10% tax. | Browser storage contains IDs/quantities; server reprices at submit. Preserve quantity editing and summaries. |
| Checkout | `cart.js:29-35,52-91,325-374` saves locally before attempting persistence; database failure is treated as non-critical. `admin/api/orders.php:73-169` accepts client totals. | Only a successful MySQL transaction creates an order. Validate customer/order/table/items, snapshot canonical prices, and return explicit failure otherwise. |
| Payment | `midtrans/token.php` contains a token-request integration. `midtrans/notification.php:12,20-31` leaves signature verification and order updates unfinished. | Demo ordering only. Do not call payment endpoints, copy exposed credentials or describe a received order as paid. |
| Receipt | `receipt.js:6-57,59-153` renders a browser-stored latest order. | Reload the persisted server order using the private `X-Receipt-Token` header, never a token in a URL. |
| Admin | `admin/database/schema.sql:8-118` describes users, orders/items and menu management. `admin/api/orders.php:41-60,217-258` does not establish a consistent authentication/transition boundary. | Preserve Asteria's protected login/session/CSRF/throttle, order queue, allowed status transitions and menu edits. Do not port unsafe public mutation routes. |

The original's payment columns and UI options are not proof of a completed payment lifecycle. Likewise, its local receipt is not proof that an order reached the database.

## Unsafe material excluded

- `.vscode/tasks.json:7,20` references execution of a supposed font when the editor opens the folder. The referenced `public/fonts/fa-solid-400.woff2` was identified in static analysis as JavaScript rather than a font.
- The original workflow definitions contain secret-search and outbound transmission behavior. They are neither reused nor triggered.
- Payment credentials and default privileged account material are excluded. Removing literals would not establish that credentials had been revoked.
- Original images, fonts and other assets lack verified reuse permission for this rewrite. Keep the clean Asteria assets and demo data instead.

This is a workflow/parity analysis, not a full historical security audit or remediation of the original repository.

## Gradual implementation

The [migration tracker](RUST-MIGRATION.md) owns the sequential PR plan. Foundation issue #4 introduces only the parallel framework/MySQL health and menu slice with private phpMyAdmin tooling. Guest checkout/receipt, admin parity and final integration/cutover are separate milestones. The PHP app stayed available until parity was verified and was then deleted after the retirement gate; no production deployment or data migration is part of these changes.
