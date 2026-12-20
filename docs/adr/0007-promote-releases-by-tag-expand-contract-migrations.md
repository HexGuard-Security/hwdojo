# Forward-compatible migrations across releases

The original tag-based promotion process has been retired. The [deployment workflow](../../.github/workflows/deploy.yml) now deploys merges to `main`. The compatibility requirement still applies.

## Decision

Changes to the application and the database may become effective at different times. The previous application version must remain usable after a migration so that a code rollback can succeed.

1. **Expand.** Add new fields or tables while existing readers and writers can still use the previous representation.
2. **Transition.** Move data and update application code. Verify the transition with representative test data.
3. **Contract.** Retire the old representation in a later release once supported application versions no longer need it.

Run `pnpm squawk` and the integration suite before submitting a migration. Explain any deliberate compatibility exception in the review and include a [recovery plan](../ops/backups.md). A code rollback leaves migrated data in place.
