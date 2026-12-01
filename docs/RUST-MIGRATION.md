# Laravel Rust migration tracker

## Decision

The December 1, 2026 rewrite targets the official Laravel Rust framework, not PHP Laravel with a separate Rust service. Version 0.1.3 is the initial pinned beta. The existing PHP application remains available during the transition; no production cutover or deployment is authorized.

Source reference: `JuliaDinda21/Chill-Cafe-Website`, freshly cloned at `63bb1ca12a45893ae0d8bb78b057dd79388b36bf`. The clone has no checked-out working files and is used for static research only. Asteria's clean baseline is `8e6389f7945781c47daa03f0714968f89243099b`.

## Boundaries retained

- Indonesian multipage guest interface and vanilla JavaScript, with no gratuitous redesign.
- Menu -> cart -> demo order -> server-generated private receipt.
- Actual MySQL persistence, canonical integer rupiah pricing and 10% demo tax.
- phpMyAdmin remains the separate database administration UI, bound locally/privately with cookie login and no embedded database credentials. No public administration endpoint.
- Transactional order snapshots, concurrent-safe idempotency, strict input validation and explicit failure responses.
- Header-only receipt bearer access; session/CSRF-protected admin login, order transitions and menu price/availability edits.
- No real payments, copied original media/code, real customer data or production credentials.

## Gradual PR delivery

Issue #3 stays open as the migration tracker. The owner explicitly requested multiple PRs for a gradual migration, not one giant PR or one commit for the whole rewrite.

1. **Foundation (issue #4):** safe source/parity analysis, pinned Laravel Rust runtime, MySQL migration/seed, health and read-only menu endpoints, private phpMyAdmin setup, targeted real tests/CI. Leave PHP as the default. This is the current implementation boundary.
2. **Guest ordering:** server-validated transactional checkout, canonical prices/tax, immutable snapshots, idempotent retries/concurrency/rollback and private header-authorized receipts. Create its own issue/branch/PR after foundation lands. Keep unported PHP/admin paths available and document which runtime the guest journey uses.
3. **Admin:** parity for protected login/session/CSRF/throttle, order queue and allowlisted status transitions, persistent menu edits. Create its own issue/branch/PR after the guest milestone lands; preserve the existing authorization boundary.
4. **Integration and cutover:** full real MySQL/browser/security parity and reproducible setup, then make Rust the documented default only after all gates pass. Keep PHP available for rollback; deletion/retirement requires a separately verified non-use/retirement gate and is not part of the foundation PR. No production deployment or data migration is implied.

Make several coherent Conventional Commits within a PR when there are genuinely distinct verified increments. Use the normal guarded squash merge for each milestone, so `main` records one squash commit per milestone, not one commit for the full migration. Each milestone closes only its own child issue and references #3; do not close #3 until all migration acceptance criteria pass. Independently test, review, publish, verify exact-head remote CI, merge and read back each milestone before moving to the next. Do not invent future PR numbers or claim planned milestones have shipped.

## Milestones

| Milestone | Evidence required | State |
| --- | --- | --- |
| Source analysis | [File-backed guest/admin workflow and real-versus-simulated map](SOURCE-ANALYSIS.md) at the recorded source revision | Static analysis recorded; no original code executed |
| Rust foundation | Actual Laravel Rust compile, `/up` and `/api/menu.php` with MySQL migration/seed | Parent passed all 4 updated HTTP/MySQL cases; Rust, database and CI/runtime scopes independently approved; combined local release gate passed; publication and exact-head remote CI pending |
| Guest order parity | Database validation, totals, snapshots, idempotency/concurrency, rollback and private receipts | Not yet verified |
| Admin parity | Login/session/CSRF/throttle, queue, valid transitions, persistent menu changes | Not yet verified |
| Browser parity | Real Rust/MySQL checkout and admin actions; keyboard/mobile/error checks | Not yet verified |
| Reproducible delivery | Locked install, setup/migration notes, dependency review, regression tests | Not yet verified |
| Publication | Independent review, exact-head CI, guarded merge and default-branch readback | Not yet verified |

The table is a migration status record, not a list of completed features. The PHP path is not retired merely because Rust compiles.

## Baseline checks already run

From the new issue worktree at the clean baseline:

- `npm ci`: succeeded; npm reported no vulnerabilities.
- `npm test`: 15 tests passed, 0 failed, 0 skipped.
- `npm run check`: passed (54 files in this fresh worktree; local evidence folders from earlier sessions are not present).
- `php -l src/config.php`, `php -l src/http.php`, `php -l src/orders.php`: passed.

These checks verify the retained app, not the Rust replacement. Rust acceptance must be demonstrated separately.

## Foundation database evidence

The local development infrastructure has been exercised independently of the Rust app:

- MySQL readback returned `8.4.13`, `MySQL Community Server - GPL`, database `asteria_rust`.
- The application account has database-scoped grants, not global administrative privileges.
- phpMyAdmin returned HTTP 200 with its username/password login form; no database login credentials are embedded in the Compose definition.
- Docker inspect confirmed the MySQL `13370` and phpMyAdmin `18085` publications bind only to `127.0.0.1`.
- The private connection files were checked as mode `0600` and ignored by Git. Their contents are intentionally excluded from evidence and logs.
- `node --test tests/infrastructure/rust-stack.test.js`: 7 passed, including generated credential permissions, non-rotation, missing-pair refusal and path-only output.
- `npm test`: 22 passed (retained frontend tests plus infrastructure tests). `npm run check`: passed for 58 files in this tree.
- MySQL and phpMyAdmin are pinned by multi-architecture OCI index digests with both AMD64 and ARM64 descriptors; their ARM64 child digests match the locally tested images. An AMD64 runtime execution has not yet been performed.
- The frozen infrastructure snapshot passed redacted Gitleaks scanning. Reviewed local Semgrep fixture tests passed 3/3, and its JavaScript eval rule scanned the infrastructure test file with no findings/errors. This is narrow rule coverage, not Bash/YAML or full-application security approval. Independent infrastructure review found an env-pair validation/overwrite defect, independently reproduced with isolated helper probes. The first focused repair rejects both original reproduced cases with exit 1 and preserves existing files; 9 infrastructure tests pass. Independent re-review found another mismatch: quoted env-file passwords can pass the helper's literal validation but be normalized differently by Compose. The parent reproduced this using isolated files and read-only `docker compose config`, without starting services. The second and final focused repair now restricts both passwords to the generated 64-character lowercase-hex format and requires the canonical literal Rust URL. The parent reran all 17 infrastructure cases, `bash -n`, and the original quoted-password probe (now exit 1, existing contents unchanged). The frozen v3 scope passed redacted Gitleaks scanning and the single-file JavaScript Semgrep rule with no findings/errors. Independent v3 infrastructure re-review passed with no security or logic findings; the parent confirmed all five current files match the reviewed hashes. A suggested literal-mask change was unnecessary: the raw test source uses the intended fixture variables, not `***`. The parent subsequently passed the integrated 38-test suite, repository checks for 60 files, shell syntax and whitespace checks, and the exact restricted Rust build/check wrapper. The exact smoke wrapper also passed all 3 HTTP/MySQL tests against a fresh disposable MySQL 8.4.13 instance; its temporary container and env file were removed. The existing PHP verification workflow is unchanged. Independent review of the frozen four-file CI/runtime scope and the separate Rust review remain pending, so publication remains blocked. The running database and existing credentials have not been modified for these fixes.
- `bash -n scripts/rust-db.sh`: passed.
- The parent refreshed the unchanged `tests/backend/integration.py` suite: all 13 tests passed against a new disposable MySQL 8.4.13 instance, including checkout persistence, private receipts, admin/session boundaries, rollback and concurrent idempotency. These are retained PHP checks, not evidence that those features have been ported to Rust. Binary logging was disabled only on that new test instance so the rollback test could create its deliberate failure trigger using a database-scoped user. The first attempt on the development server was blocked by MySQL error 1419; no global privileges or settings were changed there, and the trigger test was not skipped. The disposable instance was removed after the run.

This proves the local database/admin tooling, not Rust compilation, menu parity, checkout or admin migration. See [Rust database setup](RUST-SETUP.md). Publication and remote CI are still pending.

## Foundation Rust evidence

The parallel runtime remains a health/read-only-menu slice, not a completed checkout or admin migration.

- The returned source pins `laravel-rust = "=0.1.3"` with `database-mysql`, and retains Cargo.lock SHA-256 `107937ea14feac4af712c196bbd7b1ad56bc820989995c59bceff5d4c9ee7dff`.
- The parent independently reran the final Python HTTP suite against a new disposable MySQL 8.4.13 instance: all 3 tests passed. They assert PHP-compatible GET status/headers/JSON, a persisted price/availability edit preserved by repeat seeding and restored in `finally`, and a generic HTTP 503 for an unreachable database. The project development database was not used for this parent run, and the disposable instance was removed afterward.
- The parent passed `scripts/rust-check.sh check`, including locked fmt/test/clippy/build in the pinned restricted Rust container. The Rust harness has 0 unit/doc tests; the 3 Python E2E cases are separate evidence, not Rust unit-test coverage. The parent also reran the exact containerized smoke wrapper against a new disposable MySQL instance and passed all 3 cases.
- The parent refreshed `cargo-audit` 0.23.0 on the exact unchanged lockfile in a pinned restricted Rust container: 400 dependencies checked against 1,594 advisories, with 0 vulnerabilities and 0 informational warnings. The report has no ignored advisories or platform filters. Advisory database commit: `8b46c1ad6c00f8bf237b4b12a64652364eb3b2e8`, last updated `2026-12-01T18:08:24+01:00`. The private JSON report is retained outside the repository. This advisory check is not full-application security approval.
- The frozen 16-file Rust/reference snapshot passed redacted Gitleaks scanning. The reviewed Python Semgrep seed rules scanned the smoke file with no findings/errors; these rules do not cover Rust, which requires manual independent review.
- Independent review of the frozen Rust source failed on HTTP-method handling: Rust accepted `HEAD` and `OPTIONS` with HTTP 200 and returned an HTML 405 for `POST`, rather than PHP's 405 API response. The parent reproduced the finding against both servers using a new disposable MySQL 8.4.13 instance; GET returned matching 200 JSON responses. PHP correctly sends no response body for HEAD, even when its status is 405.
- The first focused Rust-scope repair is complete (cycle 1 of 2 used). The implementer recorded a real-server failing regression before the route change; the parent independently passed all 4 updated HTTP/MySQL cases against a new disposable MySQL 8.4.13 instance. Only `rust/src/routes/api.rs`, `rust/src/menu.rs` and `rust/tests/menu_smoke.py` differ from the original frozen Rust scope; all other source/reference hashes and Cargo.lock are unchanged. The new 16-file frozen scope passed redacted Gitleaks and the reviewed Python seed rules with no findings/errors; independent re-review of the focused Rust repair passed with no security, logic or suggestion findings. The reviewer passed pinned fmt/build/test/clippy checks (0 Rust unit/doc tests) and all 4 real-MySQL HTTP cases. The parent then reconfirmed all 16 reviewed files still match the frozen hashes and that the review execution copy and credential file were removed. This does not reset the separate infrastructure scope's exhausted 2-of-2 repair budget. The foundation remains GET-only: admin PATCH is deferred, so Rust rejects it with JSON 405 and advertises only `Allow: GET`, rather than claiming PHP's existing admin capability.
- Infrastructure re-review passed for its exact five-file scope. The parent separately found a clean-checkout CI/runtime blocker: the unchanged `scripts/rust-check.sh check` exits 125 when ignored `rust/target` is absent, because Docker cannot create that nested mountpoint beneath the read-only Rust source bind. This was reproduced in a fresh disposable copy of the frozen snapshot; creating the directory manually makes the later build pass but bypasses the documented entrypoint contract. The frozen files were not changed. Independent CI/runtime review confirmed the same blocker with no security findings and unchanged frozen hashes. Its first focused repair is complete (cycle 1 of 2 used), restricted to the wrapper and its clean-checkout regression tests. Build output now uses a sibling mount with an explicit `CARGO_TARGET_DIR`; the fixture no longer pre-creates `rust/target`. The implementer recorded the old wrapper exiting 125 and the regression suite at 5/6 passed (exit 1), then a real fresh-copy build passing with `rust/target` still absent. Its smoke receipt used the older three-case Rust suite, so it is not approval of the combined four-case tree. The workflow, runtime documentation, database tooling and PHP are unchanged by this repair.
- The parent freshly passed all 6 CI-wrapper regression tests, the integrated 38-test JavaScript/infrastructure suite, repository checks for 60 files, shell syntax and whitespace checks. A new immutable 18-file CI snapshot contains only the two CI-owned repairs plus the three separately approved Rust changes relative to the original CI snapshot; all 16 approved Rust/reference files and all 5 approved infrastructure files still match their reviewed hashes. Redacted Gitleaks found no leaks in the new CI snapshot; reviewed Semgrep fixtures passed 3/3, and the JavaScript seed rule found no issues in the changed test file. This is not Bash/Rust/YAML SAST coverage.
- Independent CI/runtime re-review passed on that exact frozen tree with no security or logic findings. The reviewer passed the documented build with both `.local` and `rust/target` absent before invocation, including fmt, locked Cargo tests (0 Rust unit/doc tests), all-target Clippy and build. The exact smoke wrapper passed all 4 current HTTP/MySQL cases against a new disposable MySQL instance. The parent then reconfirmed all 18 CI snapshot hashes, all 16 Rust/reference hashes and all 5 infrastructure hashes match, the review execution copy and smoke stages are absent, private env files remain 0600, and existing services remain running. A non-blocking suggestion to register the workflow cleanup trap before partial credential-file creation is deferred rather than changing the approved tree. Local execution was ARM64; AMD64 and exact-head GitHub CI remain unverified.
- The parent subsequently passed the combined current-tree gate after all three scoped reviews: `npm test` 38/38, repository checks for 60 files, both shell syntax checks, and the exact restricted fmt/test/Clippy/build wrapper. The exact smoke wrapper passed all 4 HTTP/MySQL tests against a new MySQL 8.4.13 instance; the unchanged PHP backend suite passed all 13 cases against another new instance. Both temporary containers, smoke stages and private test env files were confirmed removed. Retained PHP source/tests and its verification workflow remain unchanged.
- The parent refreshed the prepublication advisory check on the same lockfile using cached cargo-audit 0.23.0 in the pinned restricted container: 400 dependencies, 1,594 advisories, 0 vulnerabilities and 0 warnings, with the same advisory database revision recorded above. An initial verification attempt could not acquire the advisory lock on the read-only image path; the retry used an explicit writable tmpfs Cargo home, without source changes, suppressed advisories or platform filters. Its container was confirmed removed.
- Staged safety checks, publication and exact-head remote CI remain gates before merge. Local results do not establish AMD64 execution or remote CI success.

## Reference documents

- [Rewrite goal](RUST-MIGRATION-GOAL.md): acceptance criteria, limits and stop rules.
- [Original workflow analysis](SOURCE-ANALYSIS.md): evidence, parity boundaries and excluded unsafe behavior.
- [Existing architecture](ARCHITECTURE.md): baseline API and persistence contracts.
- [Existing setup](SETUP.md): retained PHP demo instructions until Rust setup is verified.

## Beta risk

The official installation guide labels Laravel Rust pre-1.0 and warns that APIs/configuration may break before stable. Dependency versions and compiler are pinned for this migration; production readiness and performance are not inferred from upstream benchmarks. If a required parity or security capability cannot be exercised, the migration stops at that gate rather than changing frameworks silently.
