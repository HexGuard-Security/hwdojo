# Content revisions and publication

The original workflow used Git for all edits and a separate staging environment for previews. The current importer creates new items from source. Editors manage later revisions in the application. See the [contributor runbook](../ops/runbook.md#content) for the current process.

## Decision

Editors need to preview changes without exposing work in progress to Learners. A public site build includes Published revisions. The build must reject structurally invalid content and exclude Drafts and Fixtures from public output.

## Consequences

- A Draft label controls publication in the application. It cannot hide files in a public Git repository.
- Keep material awaiting private review in the appropriate private workspace. Use synthetic examples when reporting problems.
- Separate server-only grading fields from the content sent to browsers. [ADR 0005](0005-public-pages-static-per-release.md) describes the boundary.
