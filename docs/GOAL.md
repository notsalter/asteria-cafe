# Asteria Cafe delivery contract

> Historical: this records the original design and delivery intent. The runtime is Laravel Rust; PHP-specific verification steps are no longer applicable.

Build issue #1 to completion on feat/1-asteria-cafe-foundation. Source repository is compromised and is read-only research: import no source, assets, tasks, endpoints, secrets or history from it.

## Stack and scope

Multipage HTML, CSS, vanilla JavaScript modules, Bootstrap 5.3.3 CSS, JSON seed menu, PHP 8.3+ and PDO MySQL. No frontend framework or ORM. Node is test tooling only. No actual payments; no Midtrans credentials or calls. A clearly labelled demo checkout is must-ship; optional payment integration is out of scope for this release.

## Design read

Reading this as: a cafe menu and ordering site for Indonesian guests, in a nocturnal editorial cafe style, ENERGY 2 / RHYTHM 2 / MOTION 1.

Warm paper #f3ecdf, espresso ink #26231f, muted brown #62584b, brass #82601e. A dark espresso section evokes an evening cafe rather than software tooling. Georgia serif headings suggest a printed cafe menu, system sans body supports forms. Text wordmark only; no invented logo, photographs, reviews, staff, location or hours. A single large typographic menu feature introduces the order flow; categories and a priced menu list do the work. Menu records and prices are explicitly labelled demonstration data. No illustrative assets are needed. Thin rules organise menu rows; square-ish 4px controls distinguish actions from content. Primary action uses brass; no glow or glass. Whitespace separates menu courses and order steps. No animation beyond state/hover feedback. Mobile: reflow intro, wrap categories, one-column dishes, stacked cart and checkout; tablet two-column menus; desktop menu with order summary where useful.

## Boundary contract

Public root: public/. Main pages index.html, menu.html, cart.html, receipt.html, admin.html. Assets assets/style.css and assets/app.js; JS may be split into modules.

GET api/menu.php -> {items:[{id:string,name:string,description:string,category:string,price:int,available:bool}],tax_rate:0.1,demo:true}. JSON seed in data/menu.json is array of these records. Categories: Kopi, Non-kopi, Makanan, Manis. PHP serves canonical seed menu unless admin has updated stored records. Prices integer IDR, never trusted from browser.
GET api/session.php -> {csrf_token:string,authenticated:bool}; HttpOnly SameSite session cookie. All mutations use X-CSRF-Token with same-origin cookie.
POST api/orders.php body {customer_name:string,order_type:'dine-in'|'takeaway',table_number:int|null,items:[{id:string,quantity:int}],idempotency_key:string}. Recalculate totals, validate available items and integer quantities 1..20, max 30 rows, name trimmed 1..80 Unicode chars, dine-in table 1..50. Server-generated order ID and private receipt token. Return 201 {order:{id,customer_name,order_type,table_number,items:[{id,name,price,quantity}],subtotal,tax,total,status:'received',created_at,receipt_token,demo:true}}; repeat same key same request returns original 200; different payload same key 409. Store transactionally in orders/order_items. Demo status is not payment confirmation.
GET api/orders.php?id=... -> {order:...}, authorised by the X-Receipt-Token request header OR admin session. Keep the bearer token out of URLs and access logs. GET without id is admin-only list {orders:[]}. No PII accessible by guessed id. Error JSON {error:string}, sensible 4xx/503. Database failure is an error, never local fake success.
POST api/auth.php {username,password} -> {authenticated:true}, rotate session ID. DELETE api/auth.php logs out with CSRF. No default password; CLI creates admin with password_hash. Rate limit failed logins. Admin UI login and order queue with item detail; PATCH api/orders.php {id,status:'preparing'|'ready'|'completed'|'cancelled'} enforces transitions server-side. Admin menu update via PATCH api/menu.php {id,price:int,available:bool}; admin-only, CSRF. Admin menu price 1000..1000000. Session auth failure 401, forbidden CSRF 403.

## Verification and stop rules

Write and execute failing tests before each vertical feature, then implement and rerun. Money/cart tests with node --test; PHP syntax checks; isolated MySQL integration for persistence, denied admin/receipt access, CSRF, duplicate order, server pricing, validation, rollback, status transitions and menu updates. Browser checkout and receipt using real PHP/MySQL; empty/error/loading states, keyboard paths and responsive DOM overflow at 320/390/768/1024/1440 widths; actual screenshots. Keep evidence in docs/VERIFICATION.md. All acceptance criteria from issue #1 must map to evidence.

Document setup from clean checkout, seed/admin commands, architecture, demo privacy/terms, source provenance and honest limits in docs/ with index. MIT, THIRD-PARTY notices, CONTRIBUTING, security policy, PR template; actual screenshots in README. No credentials, databases, node_modules or build output tracked.

Commit coherent increments to issue branch. Inspect diff and scan security before publishing; independent review, PR, real exact-head CI, normal guarded squash merge, readback and clean branch. No deployment, actual payments, remote DB use or branch protection changes. If an acceptance gate cannot run, report the specific blocker rather than claim completion.
