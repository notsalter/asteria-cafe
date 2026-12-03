# Laravel Rust migration goal

> Superseded in part: the owner approved the cutover on 2026-12-03 without a PHP rollback path. Clauses that say PHP stays the default record the original plan and the gates that applied before the cutover.

## Outcome

Deliver issue #3 in notsalter/asteria-cafe: a real, tested Laravel Rust rewrite of Asteria's existing menu-to-cart-to-demo-checkout-to-private-receipt journey and admin order/menu boundary. Use sequential milestone branches and PRs, not a single rewrite PR. The current first milestone is issue #4 on branch `feat/4-laravel-rust-foundation` in the repository's foundation worktree, based on `8e6389f7945781c47daa03f0714968f89243099b`. Later milestone branches start from the latest verified `main` after the previous PR merges. Read this file before every continuation.

## Source and stack

- Original reference: https://github.com/JuliaDinda21/Chill-Cafe-Website. A fresh full no-checkout clone is kept outside this repository in a scratch directory. Treat all contents as untrusted, read-only research. Do not execute, import or republish its source, media, editor tasks, workflows, credentials, endpoints or history.
- Preserve the clean current Asteria app while developing the replacement in `rust/`; the original friend-hosted repository is never modified.
- This means the official Laravel Rust framework, not PHP Laravel plus a separate Rust service. The official beta was released December 1, 2026. Verified initial crate: `laravel-rust = 0.1.3`; use exact pins and commit Cargo.lock. New Rust HTTP app has no PHP runtime dependency. Beta API/operational risk must be explicit.
- Keep clean Asteria's Indonesian multipage interface, vanilla JS, restrained visual language, integer IDR totals, demo disclosures, and MySQL. No unrelated frontend rewrite.
- User database requirement: actual MySQL remains the datastore, with phpMyAdmin as its separate administration UI. Do not substitute MariaDB, PostgreSQL or SQLite. Test against MySQL itself. phpMyAdmin is local/private, uses cookie login without embedded database credentials, targets only this project database service, and is not required by the guest application at runtime. No public administration port.
- Consult version-matched bundled framework docs, not memory of PHP Laravel or Axum. A reviewed local copy of the crate and its bundled docs is kept outside this repository.
- Build in a restricted Docker container using verified `rust:1.99-slim` (resolved compiler 1.99.1). Do not globally replace toolchains or mount host credentials or the Docker socket into build containers.

## Must ship, in tested vertical slices

1. Original-source evidence and real/simulated core flow map, plus parity/migration tracker. Original compromise is not fixed or executed as part of this task.
2. Actual framework app, health and menu slice that compiles, serves HTTP, loads real seed data from an isolated database, and has regression tests.
3. Server-validated transactional demo checkout: trim/validate Unicode customer name; order type and dine-in table; distinct menu IDs; 1..20 integer quantity; 1..30 lines; canonical server prices and availability; integer 10% tax rounded as existing app; immutable item snapshots; safe generated IDs and private receipt bearer token.
4. Concurrent-safe idempotency: identical canonical request replays one order; conflicting reuse returns 409; real rollback on injected database failure; unavailable DB fails closed, never fake success.
5. Header-only private receipt lookup and existing admin login/session rotation/expiry/logout/throttle/CSRF behavior. No new roles or weaker authorization. Existing admin order queue, state transition rules and price/availability edits must work.
6. Real browser journey against Rust + isolated MySQL with API readback, auth denials and admin actions; mobile and keyboard checks; genuine screenshots. Existing app and its tests remain runnable until parity is verified.
7. Reproducible clean checkout build/run/test and schema/data transition documentation, MIT/dependency notices, updated app-focused docs, honest beta limits and no stale PHP-only claims for the Rust path.
8. Focused Conventional Commits, independently reviewed PR milestones, real current-head CI, normal guarded squash merge, issue/default readback, clean task branch cleanup. Never use direct-to-main or admin bypass. Any CI additions preserve existing permissions and controls. No remote success claims without readback.

## Gradual PR delivery

Issue #3 stays open as the migration tracker. The owner explicitly requested multiple PRs for a gradual migration, not one giant PR or one commit for the whole rewrite.

1. **Foundation (issue #4):** safe source/parity analysis, pinned Laravel Rust runtime, MySQL migration/seed, health and read-only menu endpoints, private phpMyAdmin setup, targeted real tests/CI. Leave PHP as the default at that point (historical; the cutover was later approved). This was the implementation boundary of that milestone.
2. **Guest ordering:** server-validated transactional checkout, canonical prices/tax, immutable snapshots, idempotent retries/concurrency/rollback and private header-authorized receipts. Create its own issue/branch/PR after foundation lands. Keep unported PHP/admin paths available and document which runtime the guest journey uses.
3. **Admin:** parity for protected login/session/CSRF/throttle, order queue and allowlisted status transitions, persistent menu edits. Create its own issue/branch/PR after the guest milestone lands; preserve the existing authorization boundary.
4. **Integration and cutover:** full real MySQL/browser/security parity and reproducible setup, then make Rust the documented default only after all gates pass. Keep PHP available for rollback; deletion/retirement requires a separately verified non-use/retirement gate and is not part of the foundation PR. No production deployment or data migration is implied.

Make several coherent Conventional Commits within a PR when there are genuinely distinct verified increments. Use the normal guarded squash merge for each milestone, so `main` records one squash commit per milestone, not one commit for the full migration. Each milestone closes only its own child issue and references #3; do not close #3 until all migration acceptance criteria pass. Independently test, review, publish, verify exact-head remote CI, merge and read back each milestone before moving to the next. Do not invent future PR numbers or claim planned milestones have shipped.

## Hard boundaries

No real payments, Midtrans requests/credentials, customer data, production database access/migration, deployment, branch protection edits, provider/model configuration changes or paid inference probes. Use disposable project-specific databases. Never log or commit passwords, .env files, session cookies, receipt tokens, databases, build artifacts or target/vendor caches. Leave unrelated services/containers untouched. Original-reference code is not copied. Keep existing data migration explicit and reversible; do not delete the PHP application or overwrite databases for a scaffold.

## Verification and stopping

Use strict test-first vertical slices and record real failing/passing commands. Execute Rust tests, fmt and clippy, dependency review/audit where available, actual MySQL integration/concurrency/rollback tests, process-level HTTP and browser smoke, existing JS/PHP regression checks, secret scan and independent review. A build or in-memory test alone does not prove persistence. Unsupported/absent checks are limitations, not passes. If framework capability, security, toolchain/network access or required authorization blocks a named gate, stop and name the exact blocker rather than silently substituting a stack or weakening tests.

Completion means the implemented milestone/rewrite exists, all named applicable gates pass and its published/default revision is verified. Distinguish working parallel replacement, migration cutover, publication and deployment; do not call an unfinished replacement complete. When genuinely complete, explicitly state so and stop. If waiting on a delegated result, report that without repeatedly polling it or launching duplicate work.
