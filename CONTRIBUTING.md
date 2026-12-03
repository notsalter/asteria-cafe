# Contributing to Asteria Cafe

## Before opening a change

- Read [docs/RUST-MIGRATION-GOAL.md](docs/RUST-MIGRATION-GOAL.md) for the authorized migration record and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the runtime as it stands. Laravel Rust is the runtime; the PHP application was deleted after the retirement gate. Preserve the Indonesian interface and actual MySQL, and limit changes to the current milestone.
- Do not add credentials, customer records, local databases, generated build output, or files copied from another project.
- Keep UI copy specific to the cafe flow. Do not add invented reviews, statistics, addresses, hours, or payment claims.
- Use native HTML controls, visible labels, keyboard focus, and a real empty, loading, and error state for data views.

## Local checks

Run the checks that apply to the change:

```sh
npm test
npm run check
scripts/rust-check.sh check
```

Run `python3 scripts/rust-disposable-smoke.py` when changing schema, order handling, authentication, or menu administration, and record the exact command and result in the pull request.

## Git workflow

Use a focused branch and a Conventional Commit such as `feat: add menu filtering`. Explain behavior changes in the pull request, link the issue, and include the verification commands that actually ran. Keep the default branch protected by the repository workflow.
