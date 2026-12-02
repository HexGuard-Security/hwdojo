import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';

/**
 * The one Open Graph template (ADR 0005): built per Path, Lesson and Lab at build
 * time. Quiet, HIG-style: system greys, one indigo accent, title first.
 */
export interface OgCard {
  /** e.g. "Lesson", "Lab · Paid", "Path". */
  kind: string;
  title: string;
  /** A second line: the Path and Level, or a summary. */
  subtitle: string;
}

const require = createRequire(import.meta.url);
const font = (weight: 400 | 700) => readFileSync(require.resolve(`@fontsource/inter/files/inter-latin-${weight}-normal.woff`));
let fonts: { name: string; data: Buffer; weight: 400 | 700; style: 'normal' }[] | undefined;

type Node = { type: string; props: Record<string, unknown> & { children?: (Node | string)[] | Node | string } };
const el = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node => ({ type, props: { style, children } });

export async function ogPng(card: OgCard): Promise<Buffer> {
  fonts ??= [
    { name: 'Inter', data: font(400), weight: 400, style: 'normal' },
    { name: 'Inter', data: font(700), weight: 700, style: 'normal' },
  ];
  const title = card.title.length > 90 ? `${card.title.slice(0, 87)}…` : card.title;
  const tree = el(
    'div',
    { width: '1200px', height: '630px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#ffffff', fontFamily: 'Inter' },
    el(
      'div',
      { display: 'flex', flexDirection: 'column', width: '1088px', height: '518px', backgroundColor: '#ffffff', padding: '52px 64px', justifyContent: 'space-between' },
      el(
        'div',
        { display: 'flex', alignItems: 'center', gap: '18px' },
        el('div', { width: '18px', height: '18px', borderRadius: '9px', backgroundColor: '#2f55d4' }),
        el('div', { fontSize: '30px', fontWeight: 700, color: '#1c1e22' }, 'hwdojo'),
        el('div', { fontSize: '30px', color: '#5e6470' }, `· ${card.kind}`),
      ),
      el(
        'div',
        { display: 'flex', flexDirection: 'column', gap: '20px' },
        el('div', { fontSize: title.length > 48 ? '60px' : '72px', fontWeight: 700, color: '#1c1e22', lineHeight: 1.1, letterSpacing: '-1px' }, title),
        el('div', { fontSize: '32px', color: '#5e6470', lineHeight: 1.3 }, card.subtitle),
      ),
      el('div', { display: 'flex', height: '8px', width: '160px', borderRadius: '4px', backgroundColor: '#2f55d4' }),
    ),
  );
  const svg = await satori(tree as never, { width: 1200, height: 630, fonts });
  return new Resvg(svg, { fitTo: { mode: 'width', value: 1200 } }).render().asPng();
}

/** Where a page's OG image is published. */
export const ogUrl = (pageUrl: string) => `/og${pageUrl === '/' ? '/site' : pageUrl}.png`;
