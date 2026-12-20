# HWDOJO contributor runbook

This guide covers local checks and review. Maintainers keep host configuration, recovery commands and provider settings in the private operations guide.

## Local checks

Start with the [development setup](../../README.md#running-it-locally). Use a disposable database and synthetic data. Some checks require both submodules. Tell reviewers which checks ran and which dependencies were unavailable.

| Change | Checks |
| --- | --- |
| Shared logic or types | `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` |
| Lessons, Checkpoints or rendering | `pnpm test:content` and a local site build |
| Database queries or migrations | `pnpm test:integration` and `pnpm squawk` |
| Sign-in or another browser flow | `pnpm test:e2e` with test accounts |
| Community site | [HW101 checks](hw101.md) |

## Releases

The [deployment workflow](../../.github/workflows/deploy.yml) runs when changes land on `main`. Complete review and testing before merging. A release must preserve Published URLs or redirect them to the new location. Check the [URL list](../../content/published-urls.txt) when moving content.

Use forward-compatible database changes so an earlier application version can still read the schema. Introduce replacements before retiring old fields. Explain any data migration and its recovery strategy in the review. See [ADR 0007](../adr/0007-promote-releases-by-tag-expand-contract-migrations.md).

## Content

For a new lesson with a Checkpoint, store the grading file in the private content repository. Pin that commit and add the lesson’s `<path>/<lesson>` identifier to [the public index](../../content/private-checkpoints.txt) in the same change. Test the import with the pinned submodule.

The importer reads new items from source. Once an item exists, editors manage its revisions in the application. Editing a source file alone does not update an existing published revision.

Draft visibility in the application is separate from visibility on GitHub. Anyone can read files in a public branch. Use synthetic [fixtures](../../content/fixtures/README.md) for tests. Keep unpublished work, grading keys and paid Lab materials out of public issues and patches. Check that public builds exclude Drafts and Fixtures, and that Checkpoint grading data stays on the server.

For policy changes, follow the [privacy review guide](../legal/privacy-draft.md).

## Reporting problems

Provide the commit, the affected feature, the expected result and a minimal synthetic example. Remove personal data and identifiers from diagnostic output. Follow the [issue guide](../agents/issue-tracker.md) for sensitive reports.

See [launch checks](launch.md), [backup and recovery review](backups.md) and [monitoring](monitoring.md) for changes with operational impact.
