import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Element } from 'hast';
import { h } from 'hastscript';
import sharp from 'sharp';

/** The media library takes uploads up to 10 MB (#153), so a source image may be that big. */
export const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const RASTER = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif']);
const WIDTHS = [480, 960, 1440, 1920];

export const isMediaFile = (file: string) => RASTER.has(extname(file).toLowerCase()) || extname(file).toLowerCase() === '.svg';

export interface MediaOutput {
  /** Directory the optimised files are written to (served at `urlPrefix`). */
  dir: string;
  urlPrefix: string;
}

/**
 * Turns a source image into a `<picture>` (raster: AVIF + WebP at responsive
 * widths) or an `<img>` (SVG, kept as is). Output names are content-hashed,
 * so they can be cached forever.
 */
export async function renderImage(sourcePath: string, alt: string, out: MediaOutput): Promise<Element> {
  const bytes = readFileSync(sourcePath);
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  mkdirSync(out.dir, { recursive: true });
  const ext = extname(sourcePath).toLowerCase();

  if (ext === '.svg') {
    const name = `${hash}.svg`;
    const target = join(out.dir, name);
    if (!existsSync(target)) writeFileSync(target, bytes);
    const { width, height } = svgSize(bytes.toString('utf8'));
    return h('img', {
      src: `${out.urlPrefix}/${name}`,
      alt,
      ...(width && height ? { width, height } : {}),
      loading: 'lazy',
      decoding: 'async',
    });
  }

  const meta = await sharp(bytes).metadata();
  const original = meta.width ?? 960;
  const widths = [...WIDTHS.filter((w) => w < original), Math.min(original, WIDTHS.at(-1) ?? original)].filter(
    (w, i, all) => all.indexOf(w) === i,
  );
  const height = Math.round(((meta.height ?? original) / original) * (widths.at(-1) ?? original));
  const srcset: Record<'avif' | 'webp', string[]> = { avif: [], webp: [] };

  for (const format of ['avif', 'webp'] as const) {
    for (const w of widths) {
      const name = `${hash}-${w}.${format}`;
      const target = join(out.dir, name);
      if (!existsSync(target)) {
        const pipeline = sharp(bytes).resize({ width: w, withoutEnlargement: true });
        const buffer = format === 'avif' ? await pipeline.avif({ quality: 55 }).toBuffer() : await pipeline.webp({ quality: 78 }).toBuffer();
        writeFileSync(target, buffer);
      }
      srcset[format].push(`${out.urlPrefix}/${name} ${w}w`);
    }
  }

  const sizes = '(min-width: 53.75rem) 42.5rem, 100vw';
  const largest = widths.at(-1) ?? original;
  return h('picture', [
    h('source', { type: 'image/avif', srcset: srcset.avif.join(', '), sizes }),
    h('source', { type: 'image/webp', srcset: srcset.webp.join(', '), sizes }),
    h('img', {
      src: `${out.urlPrefix}/${hash}-${largest}.webp`,
      alt,
      width: largest,
      height,
      loading: 'lazy',
      decoding: 'async',
    }),
  ]);
}

export function sourceTooLarge(sourcePath: string): boolean {
  return statSync(sourcePath).size > MAX_SOURCE_BYTES;
}

function svgSize(svg: string): { width?: number; height?: number } {
  const root = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? '';
  const attr = (name: string) => {
    const v = new RegExp(`\\b${name}="([\\d.]+)(px)?"`, 'i').exec(root)?.[1];
    return v ? Math.round(Number(v)) : undefined;
  };
  const width = attr('width');
  const height = attr('height');
  if (width && height) return { width, height };
  const box = /\bviewBox="[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)"/i.exec(root);
  return box ? { width: Math.round(Number(box[1])), height: Math.round(Number(box[2])) } : {};
}
