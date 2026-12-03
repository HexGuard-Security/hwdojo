/**
 * Generates the favicon and app icons from the ensō (spec #95). Run when the mark changes:
 *   node apps/site/scripts/icons.ts
 * Writes into apps/site/public: favicon.svg (with a dark variant), favicon-32.png,
 * apple-touch-icon.png (180, opaque on the mat), icon-192.png and icon-512.png (padded for maskable use),
 * and the email logo, email/logo.png and email/logo@2x.png (20 px, transparent, beside the wordmark).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const out = resolve(import.meta.dirname, '../public');
const enso = (color: string) => `<path d="M18.8 6.2A9 9 0 1 0 21 12" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round"/><circle cx="12" cy="12" r="2.4" fill="${color}"/>`;

// Browsers that support SVG favicons follow the page's colour scheme through the media query.
writeFileSync(
  resolve(out, 'favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>path{stroke:#b8733a}circle{fill:#b8733a}@media (prefers-color-scheme:dark){path{stroke:#e0a066}circle{fill:#e0a066}}</style><path d="M18.8 6.2A9 9 0 1 0 21 12" fill="none" stroke-width="4" stroke-linecap="round"/><circle cx="12" cy="12" r="2.4"/></svg>\n`,
);

const png = (svg: string, size: number, file: string) => writeFileSync(resolve(out, file), new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());
png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${enso('#b8733a')}</svg>`, 32, 'favicon-32.png');
// Home-screen icons are opaque: the ensō on the mat, with room around it (maskable safe zone).
const tile = (size: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 40 40" width="${size}" height="${size}"><rect x="-8" y="-8" width="40" height="40" fill="#d9e0e5"/>${enso('#b8733a')}</svg>`;
png(tile(180), 180, 'apple-touch-icon.png');
png(tile(192), 192, 'icon-192.png');
png(tile(512), 512, 'icon-512.png');
// Email: the ensō beside the text wordmark, at 1× and 2× (spec #95).
mkdirSync(resolve(out, 'email'), { recursive: true });
png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${enso('#b8733a')}</svg>`, 20, 'email/logo.png');
png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${enso('#b8733a')}</svg>`, 40, 'email/logo@2x.png');
console.log('icons written to', out);
