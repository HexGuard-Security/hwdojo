import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The page shell the hw101 build emits for pages this server renders per request (ADR 0010):
 * dist/_shell.html, the site's own layout with one each of these markers. The look stays in the hw101
 * repository; the server fills in the page.
 */
export const SHELL_MARKERS = ['<!--hw101:title-->', '<!--hw101:description-->', '<!--hw101:canonical-->', '<!--hw101:main-->'] as const;

export interface Shell {
  html: string;
}

/** The shell, or null when the build has none or its markers aren't exactly one each. */
export function loadShell(staticDir: string): Shell | null {
  const file = join(staticDir, '_shell.html');
  if (!existsSync(file)) return null;
  const html = readFileSync(file, 'utf8');
  return SHELL_MARKERS.every((m) => html.split(m).length === 2) ? { html } : null;
}

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** A page in the shell. Title, description and canonical URL are escaped here; `main` must already be safe HTML. */
export function renderPage(shell: Shell, page: { title: string; description: string; canonical: string; main: string }): string {
  // Replaced by functions, so "$&" and friends in what Members wrote are never special.
  return shell.html
    .replace('<!--hw101:title-->', () => escapeHtml(page.title))
    .replace('<!--hw101:description-->', () => escapeHtml(page.description))
    .replace('<!--hw101:canonical-->', () => escapeHtml(page.canonical))
    .replace('<!--hw101:main-->', () => page.main);
}
