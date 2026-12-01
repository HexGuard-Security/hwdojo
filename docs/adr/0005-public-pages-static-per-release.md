# Public pages are static HTML built per release; personal state is layered on the client

Every indexable page (landing, Paths, Lessons, Lab descriptions, pricing, legal) is rendered to complete HTML from the git content at release time and reads correctly without JavaScript. That HTML never contains anything specific to one Learner: Progress, Pass status and "signed in as" are added on the client, on the same URL. Content only changes with a release (ADR 0002), so rendering per request would buy nothing, and keeping personal state out of the HTML means a page that renders differently on the server and the client is a bug to fix, never something to work around (v1 needed hydration workarounds and a build-hanging prerender hack).

## Considered options

- **Server-side rendering per request.** Rejected: it adds a render server to keep up on this box for no fresher content, and invites per-Learner HTML that can't be cached.
- **Client-only SPA.** Rejected: public pages must be indexable and fast on phones.

## Consequences

- URLs: `/paths/<path>`, `/paths/<path>/<lesson>`, `/labs/<lab>` (canonical whatever Path led there), `/labs/<lab>/bench` (noindex). Modules are anchors on the Path page. Published slugs never change silently: a rename needs a redirect entry in content, and the build fails if a Published URL disappears without one.
- A Lab's public page shows its description and Step titles; Step bodies, hints and Checks appear only on the Bench. The build fails if Checkpoint answers or Flag data appear in public HTML.
- Sitemap, Open Graph images, canonical tags (`https://hwdojo.com`) and structured data are generated at build time. Staging is never indexed.
- Core Web Vitals budgets on public pages are checked in CI against staging and block a release; the Bench loads only when opened.
- The framework is chosen in the stack decision, but it must support this model.
