# Backup and recovery review

Changes to persistent data should explain how maintainers can recover it. Include the affected tables, media or other durable files in the review. Describe the impact of a partial restore on references between records and files.

## Owner steps

Maintainers keep backup destinations, credentials, schedules and restoration commands in the private operations guide. If a script refers here because configuration is missing, pause and use that guide. Keep settings and recovery material outside Git.

## Testing a change

1. Seed an isolated development database with synthetic accounts and representative records.
2. Back up that test dataset, then restore it into an empty development environment.
3. Apply the proposed migration there. Check relationships, stored files, account access and content revision history.
4. Record which checks passed and any recovery assumptions. Share only a redacted summary.

A successful backup job alone does not establish that a restore works. Review [migration compatibility](../adr/0007-promote-releases-by-tag-expand-contract-migrations.md) before merging changes that affect saved data.
