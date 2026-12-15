# hwdojo

Source code for [hwdojo.com](https://hwdojo.com), the Hardware Hacker's Workbench. Decisions live in `GLOSSARY.md` and `docs/adr/`.

Brand assets and design tokens live in [hwdojo-brand](https://github.com/HexGuard-Security/hwdojo-brand).

## The Labs are private

`content/labs` is a git submodule of a private repository: the Lab packages (firmware, steps,
checks, solutions) and the tests that replay them, kept private because most Labs are paid.
Without it the code is all here to read, but the content build stops (Paths name Labs that
aren't there) and so do the tests that need a Lab. With access:

```sh
git submodule update --init content/labs
```

## hw101.me

`apps/hw101` is a git submodule of [HexGuard-Security/hw101](https://github.com/HexGuard-Security/hw101), the site of
hw101.me, which this server also serves (ADR 0009). Its development happens in that repository; a merge there opens a
pull request here that moves the pin, and merging that deploys it. To build it here:

```sh
git submodule update --init apps/hw101
```

## Running it locally

Needs Node 26 and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
cp .env.example .env       # then point the URLs at your Postgres
pnpm db:migrate            # applies migrations with MIGRATION_DATABASE_URL (owner role)
pnpm dev                   # builds the site, then serves it with the Hono server on PORT
```

`GET /healthz` returns `{"status":"ok","database":"ok"}` when the database answers, and 503 otherwise.

## Checks

| Command | What it runs |
| --- | --- |
| `pnpm typecheck` | `tsc -b` across packages, plus `astro check` |
| `pnpm lint` | ESLint |
| `pnpm test:unit` | Vitest, pure logic, no I/O |
| `pnpm test:integration` | Vitest against real Postgres 18. Needs `TEST_DATABASE_URL` pointing at the dev/test cluster (:5433) with rights to create databases. A migrated template database is built once per run, and each test file gets its own clone. |
| `pnpm squawk` | Lints migration SQL |
| `pnpm test:e2e` | Playwright against a locally built server on port 4190 |

Every pull request from this repository runs all of these except `pnpm test:e2e` in CI (`.github/workflows/ci.yml`), on GitHub's hosted runners.

## Layout

- `apps/site`: Astro static site (complete HTML per Release, ADR 0005)
- `apps/server`: Hono server: static files, `/healthz`, the API to come; Drizzle schema and migrations
- `packages/shared`: contracts (Zod) and the `Clock` shared by server and site
- `packages/content`, `packages/bench`: the content build and the Bench (empty for now)
- `e2e`: Playwright tests
