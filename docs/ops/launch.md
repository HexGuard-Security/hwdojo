# Release readiness

The [deployment workflow](../../.github/workflows/deploy.yml) deploys changes merged into `main`. Before merging, review the following checks.

- Verify the [local setup](../../README.md#running-it-locally) and run the relevant [test suites](runbook.md#local-checks).
- Verify Published URLs and redirects. Confirm the public build omits Drafts, test data and server-only fields.
- Exercise changed sign-in, email or payment flows with isolated test accounts and provider test settings.
- Include a compatibility plan for migrations and verify [recovery](backups.md) for changes to stored data.
- Coordinate changes that affect [HW101](hw101.md) with its maintainers.

## Configuration issues

Use local settings for development. If a release script reports a resource conflict or missing configuration, stop and contact a maintainer through the private operations channel. The maintainer guide covers service ownership, provider configuration and cutover procedures. Include the failing step and a redacted description of the error.
