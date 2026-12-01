# Releases are promoted to production by tag; migrations are forward-only and expand-then-contract

A merge to `main` deploys to staging automatically. Production changes only when a Release tag is pushed, and the deploy refuses the tag unless that commit is on `main`, has run on staging, and passed staging's smoke suite and the migration check. Production is rebuilt from the tagged commit without Drafts or Fixture content, so it runs the same code as staging, not a byte-identical artifact. Deploys run on a self-hosted GitHub Actions runner on the box (it takes no inbound connections), limited to `main` and tags; PR checks run on GitHub-hosted runners.

Each release lives in its own directory with a `current` link; a deploy runs migrations, flips the link and restarts the process (about 1–2 s of 502s, which payment webhooks survive by retrying). Rollback flips the link back and never touches the schema. That is only safe because every migration is **expand-then-contract**: it must keep the previous release working, and destructive changes (drops, renames, new NOT NULL without default) wait for a later release. Squawk enforces this in CI; a destructive migration needs an explicit `-- contract: <reason>` marker that a reviewer sees. A pgBackRest restore point is taken before every production migration, as the last resort if a migration itself is wrong.

## Considered options

- **Continuous delivery of every merge to production, Drafts behind a flag.** Rejected: ADR 0002 makes publishing a deliberate act, and Drafts must never be present in production at all.
- **Down migrations for rollback.** Rejected: drizzle-kit migrations are forward-only (ADR 0006), and down migrations that lose data are rarely tested. Expand-then-contract makes code-only rollback always safe instead.
- **Blue/green on two ports for zero-downtime deploys.** Rejected for launch: a second process and a traffic swap to avoid a 1–2 s gap that retried webhooks already tolerate.
- **Pull agent polling GitHub, or manual deploys.** Rejected as the primary path: a self-hosted runner keeps every deploy visible in GitHub without polling. The `pnpm ops deploy <env>` script it calls stays available as a manual fallback.

## Consequences

- A schema change that removes something always takes two Releases.
- Staging keeps its data across deploys (never production data), so each migration first runs against existing rows on staging.
- The runner's user can deploy and restart only the hwdojo units; it is the most privileged automation on the box and is restricted to `main` and tags.
