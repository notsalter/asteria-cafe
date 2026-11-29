# Contributing to Asteria Cafe

## Before opening a change

- Read [docs/GOAL.md](docs/GOAL.md) and keep the HTML, CSS, vanilla JavaScript, PHP, PDO, JSON and MySQL stack intact.
- Do not add credentials, customer records, local databases, generated build output, or files copied from another project.
- Keep UI copy specific to the cafe flow. Do not add invented reviews, statistics, addresses, hours, or payment claims.
- Use native HTML controls, visible labels, keyboard focus, and a real empty, loading, and error state for data views.

## Local checks

Run the checks that apply to the change:

```sh
npm test
npm run check
php -l path/to/changed.php
```

Run the disposable MySQL smoke when changing schema, order handling, authentication, or menu administration. Record the exact command and result in `docs/VERIFICATION.md`.

## Git workflow

Use a focused branch and a Conventional Commit such as `feat: add menu filtering`. Explain behavior changes in the pull request, link the issue, and include the verification commands that actually ran. Keep the default branch protected by the repository workflow.
