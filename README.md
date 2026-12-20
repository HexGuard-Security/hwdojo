# hwdojo

Source code for [hwdojo.com](https://hwdojo.com), the Hardware Hacker's Workbench. See the [glossary](GLOSSARY.md), [architecture decisions](docs/adr/) and [contributor runbook](docs/ops/runbook.md).

Brand assets and design tokens live in [hwdojo-brand](https://github.com/HexGuard-Security/hwdojo-brand).

## Reporting problems

Use the [issue guide](docs/agents/issue-tracker.md) for public bugs and feature requests. Report security concerns through the [security contact](https://hwdojo.com/.well-known/security.txt). Keep private logs, account details and unpublished material out of public reports.

## Private content

The private `content/labs` submodule holds Lab packages, their tests and lesson grading files. Use synthetic examples in public tests. The [contributor runbook](docs/ops/runbook.md) explains how to register a lesson with a Checkpoint.

The complete content build and tests that use Labs require access to the submodule. To fetch the pinned revision, run the following command.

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

Use Node 26 and the pnpm version pinned in `package.json`. Initialize the submodules you can access before installing dependencies. The full site build requires the private Labs.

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

[CI](.github/workflows/ci.yml) runs the checks above except `pnpm test:e2e` on same-repository pull requests. It also runs the content and HW101 suites, builds both sites and checks the public output. Forks lack access to the private Labs. Include the local checks you ran in your pull request.

## Layout

- `apps/site`: Astro static site (complete HTML per Release, ADR 0005)
- `apps/server`: Hono server, API, Drizzle schema and migrations
- `packages/shared`: contracts (Zod) and the `Clock` shared by server and site
- `packages/content`, `packages/bench`: the content build and the Bench
- `e2e`: Playwright tests
