import type { APIRoute } from 'astro';
import { articleCard, labCard, lessonCard, pathCard, termCard } from '../../../../lib/cards.ts';
import { ogPng } from '../../../../lib/og.ts';
import { previewOf } from '../../../../lib/preview.ts';

/** The shared-link card for the Exact preview (#146), drawn on request from the same card as the built /og images. */
export const prerender = false;

export const GET: APIRoute = async ({ locals }) => {
  const preview = previewOf(locals);
  if (!preview || preview.kind === 'problems') return new Response(null, { status: 404 });
  const card = preview.kind === 'lesson' ? lessonCard(preview.lesson) : preview.kind === 'article' ? articleCard(preview.article) : preview.kind === 'term' ? termCard(preview.term) : preview.kind === 'lab' ? labCard(preview.lab) : pathCard(preview.path);
  return new Response(new Uint8Array(await ogPng(card)), { headers: { 'content-type': 'image/png' } });
};
