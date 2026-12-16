# hw101.me's community pages are rendered per request, into the site's own shell

hw101.me's Member profiles (`/u/<handle>`, from plan 2) and its forum pages (`/forum…`, plan 3) change whenever a Member writes something. Rebuilding the site for each change would mean a release for every post, so this server renders those pages per request. That departs from ADR 0005, which covers HWDOJO's pages: their content only changes with a release.

These pages keep what matters about ADR 0005:

- **The same HTML for every visitor.** It never contains anything specific to a Member: "signed in as", edit buttons and the reply box are added on the client. That keeps the pages cacheable. Cloudflare may keep them for 60 seconds (`Cache-Control: public, max-age=0, s-maxage=60`), and a page that renders differently for different people is a bug.
- **Indexable and readable without JavaScript.** Only posting and editing need it.

The look stays in the hw101 repository. Its build emits a page shell, `dist/_shell.html`: the site's own layout (head, header, footer, styles) with one each of these markers:

| Marker | Where | Filled with |
| --- | --- | --- |
| `<!--hw101:title-->` | inside `<title>` | the page title, escaped |
| `<!--hw101:description-->` | inside the meta description's `content` | the description, escaped |
| `<!--hw101:canonical-->` | inside the canonical link's `href` | `https://hw101.me/<path>`, escaped |
| `<!--hw101:main-->` | the body of `<main>` | the page, built by the server with everything a Member typed escaped |

The build also emits `dist/community.json`, `{"cocVersion": "YYYY-MM-DD"}`: the Code of Conduct that joining accepts. The server never serves either file itself (both are a 404).

## Considered options

- **Rebuild the static site on every change.** Rejected: a release per post, and minutes before a reply shows.
- **Render on the client from a JSON API.** Rejected: profiles and threads must be indexable and readable without JavaScript.
- **Keep a copy of the layout in the server.** Rejected: two copies of the look drift apart. The shell keeps one, in the repository that owns the site.

## Consequences

- `apps/server/src/hw101/shell.ts` loads the shell at startup and checks that each marker is there exactly once. Without a valid shell, the rendered pages are a 404 and the rest of hw101.me is unchanged.
- The shell is a contract between the two repositories. hw101's tests check its markers, and hwdojo's tests use a fixture with the same markers (`makeHw101StaticDir`).
- A Member who leaves, or whose Account is disabled, disappears from rendered pages on the next request, and from Cloudflare within 60 seconds.
- **The forum (plan 3a)** uses the same shell for `/forum`, `/forum/<category>`, `/forum/t/<id>-<slug>` and `/forum/search`, cached for 30 seconds (`s-maxage=30`). Search is kept out of search engines with `X-Robots-Tag: noindex`. Post HTML is rendered through the allow-list when it is written (`community/markdown.ts`) and stored, so a page never renders Markdown per request. The reply box and the author's edit, delete and report buttons are added by the build's own script (`/api/community/forum/mine`). The static home page fills "Latest on the forum" from `/api/community/forum/recent`.
- **Images in Posts (plan 3b)** are served per request from Postgres at `/forum/images/<id>.webp`, only while their Post is visible, and cached for 5 minutes. They are not in the media folder because its backups are never deleted.
- **A Thread's address** follows its title, which can change back, so an old one answers 302 with `no-cache`, never a 301. After someone posts or edits, the page reloads with a one-off `?fresh=` query, so an edge copy can't show them the old text; the script then takes it off the address.
