import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DIST = fileURLToPath(new URL('../dist', import.meta.url));

/** Every page the site must build, by URL. */
export const ROUTES: string[] = ['/', '/villages', '/villages/seasides-2026', '/villages/seasides-2025', '/news', '/talks', '/crew', '/invite', '/code-of-conduct', '/privacy'];

/** The built HTML for a URL: dist/<path>/index.html, or dist/<name>.html for 404 and 500. */
export function page(path: string): string {
  const dir = join(DIST, path, 'index.html');
  if (existsSync(dir)) return readFileSync(dir, 'utf8');
  return readFileSync(join(DIST, `${path.replace(/^\//, '')}.html`), 'utf8');
}

/** What a reader sees: the HTML without scripts, styles, tags and entities. */
export function visibleText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ');
}

/** The <main> element's HTML. */
export const mainOf = (html: string) => html.match(/<main\b[\s\S]*<\/main>/i)?.[0] ?? '';

/** Every file under dist (relative paths). */
export function files(dir = DIST, base = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    const rel = base ? `${base}/${name}` : name;
    return statSync(full).isDirectory() ? files(full, rel) : [rel];
  });
}

export const BANNED = ['clients', 'services', 'cutting-edge', 'world-class', 'revolutionary', 'leverage', 'seamless'];

/** Members' write-ups are their authors' words, kept as published: site-copy rules don't apply to them. */
export const isWriteUp = (html: string) => html.includes('data-write-up');
