import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import { frame8N1 } from './uart.ts';

/**
 * The Mat card (spec #95): every build-time social preview (site, Paths, Lessons, Labs). A white
 * card on the bench mat: the ensō and "hwdojo" with a green kind pill, the title, the subtitle,
 * and a short green rule, or for a Lab a dark scope strip with the "hw" trace.
 */
export interface OgCard {
  /** "Path", "Lesson", "Lab · Free", "Lab · Paid", or the site's own line. */
  kind: string;
  title: string;
  /** A second line: the Path and Level, the Board and time, or a summary. */
  subtitle: string;
  /** Lab cards end in the scope strip. */
  lab?: boolean;
}

// The identity's colours (tokens.css, light): the mat, the card, ink, green, the ensō's copper, the scope.
const C = { mat: '#d9e0e5', dot: '#b9c4cc', card: '#ffffff', fg: '#16212a', muted: '#46535e', accent: '#17633f', tint: '#dcefe4', brand: '#b8733a', scope: '#090e13', grid: '#1c2733', ch1: '#f5c518' };
export const OG = { width: 1200, height: 630, margin: 44, padding: { y: 48, x: 56 }, ending: { lab: 84, rule: 8 } } as const;

/**
 * Static TTFs (satori can't read WOFF2 or variable fonts), made by scripts/subset-fonts.sh. Found next
 * to this file in source and tests, or under the site root when the built page runs at build time.
 */
function fontDir(): string {
  const candidates = [fileURLToPath(new URL('../og-fonts/', import.meta.url)), join(process.cwd(), 'src/og-fonts'), join(process.cwd(), 'apps/site/src/og-fonts')];
  const dir = candidates.find((d) => existsSync(join(d, 'hwdojo-text-Bold.ttf')));
  if (!dir) throw new Error(`social preview fonts not found in ${candidates.join(', ')}`);
  return dir;
}
let fonts: { name: string; data: Buffer; weight: 400 | 700; style: 'normal' }[] | undefined;
const loadFonts = () =>
  (fonts ??= (['Regular', 'Bold'] as const).map((w) => ({ name: 'Atkinson', data: readFileSync(join(fontDir(), `hwdojo-text-${w}.ttf`)), weight: w === 'Bold' ? 700 : 400, style: 'normal' as const })));

/** Title size by length: 76 px, 64 px for long titles, 56 px for very long ones; at most three lines. */
export function titleStyle(title: string): { text: string; size: number } {
  const text = title.length > 110 ? `${title.slice(0, 107).trimEnd()}…` : title;
  return { text, size: text.length <= 48 ? 76 : text.length <= 80 ? 64 : 56 };
}

type Node = { type: string; props: Record<string, unknown> };
const el = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node => ({ type, props: { style, children } });
const img = (src: string, width: number, height: number, style: Record<string, unknown> = {}): Node => ({ type: 'img', props: { src, width, height, style } });
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

const enso = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M18.8 6.2A9 9 0 1 0 21 12" fill="none" stroke="${C.brand}" stroke-width="4" stroke-linecap="round"/><circle cx="12" cy="12" r="2.4" fill="${C.brand}"/></svg>`,
);

// The mat's dot grid as its own layer behind the card (satori doesn't tile radial gradients, and
// absolutely positioned layers paint last, so the card is positioned after it).
const dots = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${OG.width}" height="${OG.height}">${Array.from({ length: 43 }, (_, x) => Array.from({ length: 23 }, (_, y) => `<circle cx="${x * 28 + 14}" cy="${y * 28 + 14}" r="2" fill="${C.dot}"/>`).join('')).join('')}</svg>`,
);

/** The landing hero's real UART frames, "hw" at 8N1, as a glowing channel-1 trace on a graticule. */
function trace(width: number, height: number): string {
  const bits = [1, 1, ...frame8N1(0x68), 1, ...frame8N1(0x77), 1, 1];
  const step = width / bits.length;
  const [hi, lo] = [height * 0.28, height * 0.72];
  let d = `M0 ${hi}`;
  bits.forEach((bit, i) => (d += ` V${bit ? hi : lo} H${((i + 1) * step).toFixed(1)}`));
  const grid =
    Array.from({ length: 13 }, (_, i) => `<line x1="${(i * width) / 12}" y1="0" x2="${(i * width) / 12}" y2="${height}" stroke="${C.grid}"/>`).join('') +
    Array.from({ length: 5 }, (_, i) => `<line x1="0" y1="${(i * height) / 4}" x2="${width}" y2="${(i * height) / 4}" stroke="${C.grid}"/>`).join('');
  return svgUri(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${grid}<filter id="g"><feGaussianBlur stdDeviation="3"/></filter><path d="${d}" fill="none" stroke="${C.ch1}" stroke-width="5" filter="url(#g)" opacity=".7"/><path d="${d}" fill="none" stroke="${C.ch1}" stroke-width="3"/></svg>`,
  );
}

function tree(card: OgCard): Node {
  const title = titleStyle(card.title);
  const cardWidth = OG.width - 2 * OG.margin;
  const inner = cardWidth - 2 * OG.padding.x;
  return el(
    'div',
    { position: 'relative', display: 'flex', width: `${OG.width}px`, height: `${OG.height}px`, backgroundColor: C.mat, fontFamily: 'Atkinson' },
    img(dots, OG.width, OG.height, { position: 'absolute', top: 0, left: 0 }),
    el(
      'div',
      {
        position: 'absolute', top: `${OG.margin}px`, left: `${OG.margin}px`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        boxSizing: 'border-box', width: `${cardWidth}px`, height: `${OG.height - 2 * OG.margin}px`, padding: `${OG.padding.y}px ${OG.padding.x}px`,
        backgroundColor: C.card, borderRadius: '28px', boxShadow: '0 18px 40px rgba(10,30,40,0.18)', overflow: 'hidden',
      },
      el(
        'div',
        { display: 'flex', alignItems: 'center', gap: '16px' },
        img(enso, 44, 44),
        el('div', { fontSize: '34px', fontWeight: 700, color: C.fg }, 'hwdojo'),
        el('div', { display: 'flex', marginLeft: '10px', padding: '6px 18px', borderRadius: '999px', backgroundColor: C.tint, color: C.accent, fontSize: '26px', fontWeight: 700 }, card.kind),
      ),
      el(
        'div',
        { display: 'flex', flexDirection: 'column', gap: '18px', width: `${inner}px` },
        el('div', { display: 'block', fontSize: `${title.size}px`, fontWeight: 700, color: C.fg, lineHeight: 1.08, letterSpacing: '-1.5px', lineClamp: 3 }, title.text),
        el('div', { display: 'block', fontSize: '32px', color: C.muted, lineHeight: 1.3, lineClamp: 1 }, card.subtitle),
      ),
      card.lab
        ? el('div', { display: 'flex', alignItems: 'center', height: `${OG.ending.lab}px`, padding: '0 20px', borderRadius: '14px', backgroundColor: C.scope }, img(trace(inner - 40, 70), inner - 40, 70))
        : el('div', { display: 'flex', height: `${OG.ending.rule}px`, width: '140px', borderRadius: '4px', backgroundColor: C.accent }),
    ),
  );
}

/** The card as SVG; `embedFont: false` keeps text as <text> elements (used by tests to check fit). */
export const ogSvg = (card: OgCard, { embedFont = true } = {}) => satori(tree(card) as never, { width: OG.width, height: OG.height, fonts: loadFonts(), embedFont });

export async function ogPng(card: OgCard): Promise<Buffer> {
  return new Resvg(await ogSvg(card), { fitTo: { mode: 'width', value: OG.width } }).render().asPng();
}

/** Where a page's OG image is published. */
export const ogUrl = (pageUrl: string) => `/og${pageUrl === '/' ? '/site' : pageUrl}.png`;
