import { t } from '@hwdojo/shared';
import type { APIRoute, GetStaticPaths } from 'astro';
import { content, levelNames } from '../../content.ts';
import { type OgCard, ogPng } from '../../lib/og.ts';

/** One Open Graph image per Path, Lesson and Lab (and one for the site), built with the static output. */
export const getStaticPaths = (() => {
  const cards: { slug: string; card: OgCard }[] = [
    { slug: 'site', card: { kind: 'Hardware hacking, hands-on', title: t('landing.heading'), subtitle: 'Paths, Lessons and Labs on emulated boards' } },
    ...content.paths.map((p) => ({ slug: p.url.slice(1), card: { kind: 'Path', title: p.title, subtitle: `${levelNames[p.level]} · ${p.itemCount} Items` } })),
    ...content.lessons.map((l) => ({ slug: l.url.slice(1), card: { kind: 'Lesson', title: l.title, subtitle: `${l.pathTitle} · ${levelNames[l.level]}` } })),
    ...content.labs.map((l) => ({ slug: l.url.slice(1), card: { kind: l.access === 'paid' ? 'Lab · Paid' : 'Lab · Free', title: l.title, subtitle: `${l.board.name} · ${l.minutes} min`, lab: true } })),
  ];
  return cards.map(({ slug, card }) => ({ params: { slug }, props: { card } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => new Response(new Uint8Array(await ogPng((props as { card: OgCard }).card)), { headers: { 'content-type': 'image/png' } });
