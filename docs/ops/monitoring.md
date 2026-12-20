# Monitoring and diagnostics

A useful diagnostic identifies a failed operation without exposing the person who triggered it. Prefer stable event names, coarse outcome codes, durations and aggregate counts.

## Changes to logging

- Verify expected success, failure and retry paths with synthetic local data.
- Exclude request bodies, personal details, cookies, authorization headers, credentials, sign-in codes and payment information from reports.
- Review exception messages and URL parameters for accidental data collection. Check that repeated failures do not flood the logs.
- Document what a new metric measures and which change in behaviour would need attention.

## Reporting a regression

Include the build revision, affected feature, approximate time and a minimal reproduction. Use the [issue guide](../agents/issue-tracker.md) for sensitive reports. Maintainers keep alert routing, service settings and [backup checks](backups.md) in the private operations guide.
