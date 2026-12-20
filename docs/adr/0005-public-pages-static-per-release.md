# Static learning pages and personal state

Render public learning pages as complete HTML so visitors can read them without JavaScript. The build uses published revisions of database-backed learning content. Member profiles and forum pages follow the separate rendering model in [ADR 0010](0010-community-pages-rendered-per-request.md).

## Decision

Serve one public version of a page at its canonical URL. Load account-specific details such as Progress and Pass status separately. This keeps personal state out of the shared page and gives search engines the same reading material as visitors.

## Consequences

- Keep Published URLs stable. A renamed page needs a redirect. The release checks reject accidental removals.
- A public Lab page can describe the Lab and list Step titles. Step bodies, hints and Checks belong on the Bench.
- Public output must exclude Checkpoint grading data and Learner-specific Flags. The [content build](../../packages/content/src/build.ts) separates server and browser content.
- Generate a sitemap, canonical links and share metadata as part of the site build.
