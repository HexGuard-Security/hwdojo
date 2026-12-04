import type { APIRoute } from 'astro';
import { content } from '../content.ts';

/**
 * The sitemap: indexable pages only (ADR 0005). Published content, never Drafts or
 * Retired pages, nor pages hidden from search (#157); lastmod is the content folder's last git commit.
 */
const ORIGIN = 'https://hwdojo.com';
const PAGES = ['/', '/paths', '/labs', '/pricing', '/contact'];

export const GET: APIRoute = () => {
  const entries: { loc: string; lastmod: string | null }[] = [
    ...PAGES.map((p) => ({ loc: p, lastmod: null })),
    ...content.legal.map((l) => ({ loc: l.url, lastmod: l.versions[0]?.effective ?? null })),
    ...(content.accessibility ? [{ loc: '/accessibility', lastmod: content.accessibility.updated }] : []),
    ...content.paths.filter((p) => p.status === 'published' && !p.search.hidden).map((p) => ({ loc: p.url, lastmod: p.updatedAt })),
    ...content.lessons.filter((l) => l.status === 'published' && !l.search.hidden).map((l) => ({ loc: l.url, lastmod: l.updatedAt })),
    ...content.labs.filter((l) => l.status === 'published').map((l) => ({ loc: l.url, lastmod: l.updatedAt })),
  ];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map((e) => `  <url><loc>${ORIGIN}${e.loc === '/' ? '/' : e.loc}</loc>${e.lastmod ? `<lastmod>${e.lastmod.slice(0, 10)}</lastmod>` : ''}</url>`),
    '</urlset>',
    '',
  ].join('\n');
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
};
