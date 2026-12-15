import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import satori from 'satori';
import { frame8N1 } from './uart.ts';

/**
 * The social card: every build-time social preview (site, Paths, Lessons, Labs), in the HWDOJO brand
 * (github.com/HexGuard-Security/hwdojo-brand). An Ink panel on Bone, like the brand sheet: the mark
 * and wordmark with the kind as a Signal label, the title in the display cut (Archivo ExtraBold,
 * condensed, capitals), the subtitle, and a short Signal rule, or for a Lab a scope strip with the
 * "hw" trace.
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

// The brand's colours (tokens.css): Bone and its dots, the Ink panel, Bone text, Stone, Signal, the scope.
const C = { mat: '#ede9e1', dot: '#dcd6ca', card: '#121212', fg: '#ede9e1', muted: '#a39c90', signal: '#ff5a1f', scope: '#000000', grid: '#2b2825', ch1: '#ff5a1f' };
export const OG = { width: 1200, height: 630, margin: 44, padding: { y: 48, x: 56 }, ending: { lab: 84, rule: 8 } } as const;

/**
 * Static TTFs (satori can't read WOFF2 or variable fonts), made by scripts/subset-fonts.sh. Found next
 * to this file in source and tests, or under the site root when the built page runs at build time.
 */
function fontDir(): string {
  const candidates = [fileURLToPath(new URL('../og-fonts/', import.meta.url)), join(process.cwd(), 'src/og-fonts'), join(process.cwd(), 'apps/site/src/og-fonts')];
  const dir = candidates.find((d) => existsSync(join(d, 'archivo-Display.ttf')));
  if (!dir) throw new Error(`social preview fonts not found in ${candidates.join(', ')}`);
  return dir;
}
type Font = { name: string; data: Buffer; weight: 400 | 500 | 800; style: 'normal' };
let fonts: Font[] | undefined;
const loadFonts = () =>
  (fonts ??= [
    { name: 'Archivo', data: readFileSync(join(fontDir(), 'archivo-Regular.ttf')), weight: 400, style: 'normal' },
    { name: 'Archivo Display', data: readFileSync(join(fontDir(), 'archivo-Display.ttf')), weight: 800, style: 'normal' },
    // Unmodified (its licence reserves the name "Plex", so it isn't subset).
    { name: 'IBM Plex Mono', data: readFileSync(join(fontDir(), 'IBMPlexMono-Medium.ttf')), weight: 500, style: 'normal' },
  ]);

/** Title size by length: 76 px, 64 px for long titles, 56 px for very long ones; at most three lines. */
export function titleStyle(title: string): { text: string; size: number } {
  const text = title.length > 110 ? `${title.slice(0, 107).trimEnd()}…` : title;
  return { text, size: text.length <= 48 ? 76 : text.length <= 80 ? 64 : 56 };
}

type Node = { type: string; props: Record<string, unknown> };
const el = (type: string, style: Record<string, unknown>, ...children: (Node | string)[]): Node => ({ type, props: { style, children } });
const img = (src: string, width: number, height: number, style: Record<string, unknown> = {}): Node => ({ type: 'img', props: { src, width, height, style } });
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

/** The mark and outlined wordmark from the brand kit, the wordmark centred on the mark (as in the top bar). */
const LOCKUP = { width: 392.6, height: 79.6 };
const lockup = svgUri(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 10.2 ${LOCKUP.width} ${LOCKUP.height}"><path fill-rule="evenodd" fill="${C.signal}" d="M4 50 L27 10.2 L73 10.2 L96 50 L73 89.8 L27 89.8 Z M24 24 H76 V34 H68 V44 H74 V52 H68 V89.8 H59 V52 H41 V89.8 H32 V52 H26 V44 H32 V34 H24 Z M41 34 H59 V44 H41 Z"/><path fill="${C.fg}" transform="translate(0 11.09)" d="M122.11 64.34V13.48H134.07V33.46H146.42V13.48H158.36V64.34H146.42V43.58H134.07V64.34ZM173.47 64.34 163.72 13.48H176.07L179.67 38.35Q179.96 40.26 180.15 41.95Q180.34 43.65 180.51 45.04Q180.67 46.43 180.76 47.44H181.27Q181.34 46.72 181.49 45.54Q181.64 44.36 181.83 43.01Q182.02 41.66 182.2 40.42Q182.39 39.17 182.49 38.35L186.7 13.48H199.63L203.47 38.35Q203.65 39.49 203.85 41.06Q204.05 42.64 204.26 44.3Q204.47 45.97 204.62 47.44H205.11Q205.16 46.77 205.3 45.62Q205.45 44.47 205.61 43.16Q205.77 41.85 205.95 40.59Q206.13 39.32 206.28 38.35L210.23 13.48H221.72L211.75 64.34H198.44L194.16 38.96Q193.91 37.16 193.67 35.41Q193.42 33.66 193.25 32.21Q193.08 30.75 192.99 29.86H192.52Q192.42 30.82 192.18 32.53Q191.94 34.25 191.67 36Q191.41 37.75 191.19 38.98L186.83 64.34ZM227.04 64.34V13.48H244.52Q251.35 13.48 255.6 16.17Q259.85 18.86 261.85 24.44Q263.85 30.02 263.85 38.8Q263.85 47.5 261.81 53.17Q259.78 58.84 255.49 61.59Q251.2 64.34 244.35 64.34ZM239.01 54.39H243.74Q245.83 54.39 247.34 53.72Q248.85 53.05 249.79 51.59Q250.74 50.14 251.2 47.8Q251.65 45.47 251.65 42.17V36.3Q251.65 32.97 251.2 30.55Q250.74 28.12 249.81 26.55Q248.87 24.98 247.35 24.21Q245.83 23.43 243.74 23.43H239.01ZM290.72 65.23Q283.96 65.23 279.33 62.45Q274.7 59.67 272.32 53.84Q269.95 48.01 269.95 38.92Q269.95 29.81 272.32 23.99Q274.7 18.18 279.33 15.38Q283.96 12.59 290.72 12.59Q297.52 12.59 302.16 15.38Q306.8 18.18 309.15 23.99Q311.51 29.81 311.51 38.92Q311.51 48.01 309.15 53.84Q306.8 59.67 302.16 62.45Q297.52 65.23 290.72 65.23ZM290.72 55.32Q293.04 55.32 294.66 54.45Q296.28 53.58 297.31 51.91Q298.35 50.24 298.83 47.82Q299.32 45.4 299.32 42.3V35.53Q299.32 32.41 298.83 30Q298.35 27.59 297.31 25.92Q296.28 24.25 294.66 23.38Q293.04 22.51 290.72 22.51Q288.42 22.51 286.79 23.38Q285.16 24.25 284.13 25.92Q283.1 27.59 282.63 30Q282.15 32.41 282.15 35.53V42.3Q282.15 45.4 282.63 47.82Q283.1 50.24 284.13 51.91Q285.16 53.58 286.79 54.45Q288.42 55.32 290.72 55.32ZM331.61 65.23Q326.79 65.23 323.25 63.69Q319.72 62.15 317.79 58.84Q315.87 55.53 315.87 50.28V47.38H327.38V49.78Q327.38 52.51 328.34 53.91Q329.31 55.32 331.64 55.32Q334.02 55.32 335 53.73Q335.98 52.15 335.98 49.01V13.48H347.93V49.42Q347.93 55.03 345.86 58.53Q343.79 62.03 340.13 63.63Q336.46 65.23 331.61 65.23ZM375.82 65.23Q369.06 65.23 364.43 62.45Q359.8 59.67 357.42 53.84Q355.05 48.01 355.05 38.92Q355.05 29.81 357.42 23.99Q359.8 18.18 364.43 15.38Q369.06 12.59 375.82 12.59Q382.62 12.59 387.26 15.38Q391.9 18.18 394.25 23.99Q396.61 29.81 396.61 38.92Q396.61 48.01 394.25 53.84Q391.9 59.67 387.26 62.45Q382.62 65.23 375.82 65.23ZM375.82 55.32Q378.14 55.32 379.76 54.45Q381.38 53.58 382.41 51.91Q383.45 50.24 383.93 47.82Q384.42 45.4 384.42 42.3V35.53Q384.42 32.41 383.93 30Q383.45 27.59 382.41 25.92Q381.38 24.25 379.76 23.38Q378.14 22.51 375.82 22.51Q373.52 22.51 371.89 23.38Q370.26 24.25 369.23 25.92Q368.2 27.59 367.73 30Q367.25 32.41 367.25 35.53V42.3Q367.25 45.4 367.73 47.82Q368.2 50.24 369.23 51.91Q370.26 53.58 371.89 54.45Q373.52 55.32 375.82 55.32Z"/></svg>`,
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
    { position: 'relative', display: 'flex', width: `${OG.width}px`, height: `${OG.height}px`, backgroundColor: C.mat, fontFamily: 'Archivo' },
    img(dots, OG.width, OG.height, { position: 'absolute', top: 0, left: 0 }),
    el(
      'div',
      {
        position: 'absolute', top: `${OG.margin}px`, left: `${OG.margin}px`, display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
        boxSizing: 'border-box', width: `${cardWidth}px`, height: `${OG.height - 2 * OG.margin}px`, padding: `${OG.padding.y}px ${OG.padding.x}px`,
        backgroundColor: C.card, borderRadius: '4px', overflow: 'hidden',
      },
      el(
        'div',
        { display: 'flex', alignItems: 'center', gap: '28px' },
        img(lockup, Math.round((44 * LOCKUP.width) / LOCKUP.height), 44),
        el('div', { display: 'flex', fontFamily: 'IBM Plex Mono', fontSize: '22px', fontWeight: 500, letterSpacing: '4px', textTransform: 'uppercase', color: C.signal }, card.kind),
      ),
      el(
        'div',
        { display: 'flex', flexDirection: 'column', gap: '18px', width: `${inner}px` },
        el('div', { display: 'block', fontFamily: 'Archivo Display', fontSize: `${title.size}px`, fontWeight: 800, color: C.fg, lineHeight: 1.02, textTransform: 'uppercase', lineClamp: 3 }, title.text),
        el('div', { display: 'block', fontSize: '32px', color: C.muted, lineHeight: 1.3, lineClamp: 1 }, card.subtitle),
      ),
      card.lab
        ? el('div', { display: 'flex', alignItems: 'center', height: `${OG.ending.lab}px`, padding: '0 20px', borderRadius: '4px', border: `1px solid ${C.grid}`, backgroundColor: C.scope }, img(trace(inner - 40, 70), inner - 40, 70))
        : el('div', { display: 'flex', height: `${OG.ending.rule}px`, width: '140px', borderRadius: '4px', backgroundColor: C.signal }),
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
