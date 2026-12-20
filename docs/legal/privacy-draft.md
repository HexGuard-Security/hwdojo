# Reviewing privacy policy changes

[Published policy versions](../../content/legal/privacy/) use their effective date as the filename. The public site builds these versions from source. Treat every file added to that directory as public.

## Before publication

Maintain draft wording, review discussions and pending provider details in the private review workspace. A comment, an unlinked page or a file outside the build directory still appears in a public Git repository.

Check the proposed policy against the actual data flows and retention periods. Review the behaviour of both HWDOJO and HW101 when they share a feature. Confirm the effective date and the notification plan with the responsible reviewer.

## Publishing an approved version

1. Add the approved wording as a new `YYYY-MM-DD.md` file under `content/legal/privacy/`. Keep older versions available.
2. Check frontmatter, seller substitutions, links and retention tables. Remove placeholders and internal notes before sharing the change.
3. Run the [content tests](../../packages/content/test/privacy-draft.test.ts) and inspect the rendered policy and its version history locally.

Use synthetic data for regression cases. Keep the underlying review material private.
