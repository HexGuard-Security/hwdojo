/**
 * Generates the favicon, app icons and email logo from the HWDOJO mark (a torii gate cut from the
 * HexGuard hex; github.com/HexGuard-Security/hwdojo-brand). Run when the mark changes:
 *   node apps/site/scripts/icons.ts
 * Writes into apps/site/public: favicon.svg, favicon-32.png, apple-touch-icon.png (180, Signal on
 * Ink, like the kit's app icon), icon-192.png and icon-512.png (padded for maskable use), and the
 * email logo, email/logo.png and email/logo@2x.png (20 px, transparent, beside the wordmark).
 * favicon.ico (16/32/48, the orange mark) is copied as is from the brand kit's favicon folder.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const out = resolve(import.meta.dirname, '../public');
const SIGNAL = '#FF5A1F';
const INK = '#121212';
/** The mark in a 100 × 100 box, centred. */
const mark = (color: string) => `<path fill-rule="evenodd" d="M4 50 L27 10.2 L73 10.2 L96 50 L73 89.8 L27 89.8 Z M24 24 H76 V34 H68 V44 H74 V52 H68 V89.8 H59 V52 H41 V89.8 H32 V52 H26 V44 H32 V34 H24 Z M41 34 H59 V44 H41 Z" fill="${color}"/>`;
const square = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;

// Signal reads on light and dark tabs alike, so the favicon needs no dark variant.
writeFileSync(resolve(out, 'favicon.svg'), square(mark(SIGNAL)) + '\n');

const png = (svg: string, size: number, file: string) => writeFileSync(resolve(out, file), new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());
png(square(mark(SIGNAL)), 32, 'favicon-32.png');
// Home-screen icons are opaque: the mark on Ink, with room around it (maskable safe zone).
const tile = (scale: number) => square(`<rect width="100" height="100" fill="${INK}"/><g transform="translate(${50 - 50 * scale} ${50 - 50 * scale}) scale(${scale})">${mark(SIGNAL)}</g>`);
png(tile(0.62), 180, 'apple-touch-icon.png');
png(tile(0.56), 192, 'icon-192.png');
png(tile(0.56), 512, 'icon-512.png');
// Email: the mark beside the text wordmark, at 1× and 2×.
mkdirSync(resolve(out, 'email'), { recursive: true });
png(square(mark(SIGNAL)), 20, 'email/logo.png');
png(square(mark(SIGNAL)), 40, 'email/logo@2x.png');
console.log('icons written to', out);
