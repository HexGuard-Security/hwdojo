import { t } from '@hwdojo/shared';
import type { APIRoute, GetStaticPaths } from 'astro';
import { content } from '../../content.ts';
import { labCard, lessonCard, pathCard } from '../../lib/cards.ts';
import { type OgCard, ogPng } from '../../lib/og.ts';

/** One Open Graph image per Path, Lesson and Lab (and one for the site), built with the static output. */
export const getStaticPaths = (() => {
  const cards: { slug: string; card: OgCard }[] = [
    { slug: 'site', card: { kind: 'Hardware hacking, hands-on', title: t('landing.heading'), subtitle: 'Paths, Lessons and Labs on emulated boards' } },
    ...content.paths.map((p) => ({ slug: p.url.slice(1), card: pathCard(p) })),
    ...content.lessons.map((l) => ({ slug: l.url.slice(1), card: lessonCard(l) })),
    ...content.labs.map((l) => ({ slug: l.url.slice(1), card: labCard(l) })),
  ];
  return cards.map(({ slug, card }) => ({ params: { slug }, props: { card } }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) => new Response(new Uint8Array(await ogPng((props as { card: OgCard }).card)), { headers: { 'content-type': 'image/png' } });
