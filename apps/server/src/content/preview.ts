import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import type { ArticlePage, LabPage, LessonPage, PathPage, TermPage } from '@hwdojo/content';
import type { Context } from 'hono';

/**
 * Exact preview (spec #139, ticket #146): the site's own page components render a Draft or an
 * unpublished change on request. The site's build writes them as a small server bundle
 * (apps/site/dist-server, Astro's Node adapter in middleware mode) next to the static pages; the
 * admin API checks the viewer, builds the item as Publish would, and hands the result to that
 * bundle as Astro locals.
 */

/** What the preview routes read from Astro locals (apps/site/src/lib/preview.ts has the same shape). */
export type Preview = { kind: 'lesson'; lesson: LessonPage; path: PathPage | undefined } | { kind: 'path'; path: PathPage } | { kind: 'article'; article: ArticlePage } | { kind: 'term'; term: TermPage } | { kind: 'lab'; lab: LabPage } | { kind: 'problems'; title: string; problems: string[] };

type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void, locals: object) => void;

/**
 * Renders a preview route of the site's server bundle. The response is written straight to Node's
 * response, so it carries its own headers: never indexed or cached, framed only by the admin.
 */
export function previewRenderer(entry: string, contentSecurityPolicy: string) {
  let loaded: Promise<Handler | null> | undefined;
  const handler = () => (loaded ??= existsSync(entry) ? import(pathToFileURL(entry).href).then((m: { handler: Handler }) => m.handler) : Promise.resolve(null));

  return async (c: Context, astroPath: string, preview: Preview): Promise<Response> => {
    const render = await handler();
    const env = c.env as { incoming?: IncomingMessage; outgoing?: ServerResponse } | undefined;
    if (!render || !env?.incoming || !env.outgoing) return c.json({ code: 'PREVIEW_UNAVAILABLE' }, 503);
    const { incoming, outgoing } = env;
    outgoing.setHeader('Cache-Control', 'no-store');
    outgoing.setHeader('X-Robots-Tag', 'noindex, nofollow');
    outgoing.setHeader('X-Content-Type-Options', 'nosniff');
    outgoing.setHeader('Referrer-Policy', 'same-origin');
    outgoing.setHeader('Content-Security-Policy', contentSecurityPolicy);
    incoming.url = astroPath;
    await new Promise<void>((resolve) => {
      outgoing.once('finish', resolve);
      outgoing.once('close', resolve);
      render(
        incoming,
        outgoing,
        () => {
          outgoing.statusCode = 404;
          outgoing.end();
        },
        { preview },
      );
    });
    // The response is complete. Middleware that set headers makes Hono rebuild the marker below
    // as an ordinary Response, which node-server would then try to write a second time
    // (ERR_HTTP_HEADERS_SENT, and a torn-down keep-alive connection), so later writes are dropped.
    outgoing.writeHead = (() => outgoing) as unknown as typeof outgoing.writeHead;
    outgoing.end = (() => outgoing) as unknown as typeof outgoing.end;
    return RESPONSE_ALREADY_SENT;
  };
}
export type PreviewRenderer = ReturnType<typeof previewRenderer>;
