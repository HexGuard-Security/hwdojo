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

### Before removing content files

Check that Postgres holds every item in `content/`. Fetch the pinned `content/labs` submodule first, and use the `DATABASE_URL` of the environment you name. Run it where that environment's image files are, with `MEDIA_DIR` set to their folder, as a user who can read them:

```sh
DATABASE_URL=… MEDIA_DIR=… node apps/server/src/content/retire-check-cli.ts --set production   # or staging
```

The check changes nothing: it runs in one read-only transaction and only reads the image files. It prints addresses and counts, which include Draft addresses, so keep the output out of public issues.

| Exit | Meaning |
| --- | --- |
| 0 | Nothing is missing or damaged. Items listed as different were edited in the admin, which is expected. |
| 1 | Something is missing, such as an item, or the place in the Path order of a Path that `catalogue.yaml` lists, or an image file is missing or damaged. This includes an item that is Published or Retired in the files but only a Draft in Postgres, which a build from Postgres leaves out. Importing again doesn't change it: a person should either publish the item in the admin or correct the file's status before trying again. Keep the files. |
| 2 | Not a result: wrong usage, unreadable content or image files, a repeated redirect source, no private Labs, or no answer from the database. |

A pass is one requirement. Before files are removed you also need a tested backup and a successful build from Postgres. The check reads every image that any Revision uses, older ones included, where the build would find it: on disk, or else in the older `content_media` table. It compares the bytes with their SHA-256. It doesn't show that the backup holds them or that the site builds. Record the commit, the submodule pin, the environment and the time with the result, and run it again if any of them, or the content, has changed.

## Answers to Support replies

Support replies carry their own Reply-To address on `mail.hwdojo.com`. Resend receives the answer and calls `/api/webhooks/resend`. The server fetches the text, adds it to the conversation, marks it New and sends a copy to support@. Until `RESEND_RECEIVING_API_KEY` is set, replies use support@ as before.

To turn it on:

1. In Resend, check that receiving is **verified** for `mail.hwdojo.com`.
2. Add `email.received` to the events of the existing webhook for `/api/webhooks/resend`.
3. Create an API key with full access. A sending key can't read mail.
4. Set `RESEND_RECEIVING_API_KEY` in the environment's settings and restart the server.

A delivery that can't be read answers 503, and Resend tries again for about a day. `support answer not read` in the log says why. Resend keeps received mail for 30 days. To turn it off, remove the key: later replies use support@, but answers to addresses already sent out stay in Resend only, so check there. Changing `AUTH_SECRET` has the same effect on addresses already sent out.

## Reporting problems

Provide the commit, the affected feature, the expected result and a minimal synthetic example. Remove personal data and identifiers from diagnostic output. Follow the [issue guide](../agents/issue-tracker.md) for sensitive reports.

See [launch checks](launch.md), [backup and recovery review](backups.md) and [monitoring](monitoring.md) for changes with operational impact.
