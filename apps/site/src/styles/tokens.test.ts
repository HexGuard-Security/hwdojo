import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Contrast of every token pair used for text, in each appearance (WCAG 2.2 AA). */
const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function block(selectorStart: string): Record<string, string> {
  const at = css.indexOf(selectorStart);
  if (at < 0) throw new Error(`no block ${selectorStart}`);
  const open = css.indexOf(':root {', at);
  const body = css.slice(open, css.indexOf('}', open));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
}
const dark = block(':root {');
const darkMore = { ...dark, ...block('@media (prefers-contrast: more) {') };

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** [text, background, minimum]: body text needs 4.5:1. */
const pairs: [string, string, number][] = [
  ['fg', 'bg', 4.5], ['fg', 'surface', 4.5], ['fg', 'side', 4.5], ['fg', 'tint', 4.5],
  ['muted', 'bg', 4.5], ['muted', 'surface', 4.5], ['muted', 'side', 4.5],
  ['accent', 'bg', 4.5], ['accent', 'surface', 4.5], ['accent', 'tint', 4.5],
  ['accent-fg', 'accent', 4.5], ['ok', 'surface', 4.5],
  ['scope-fg', 'scope-bg', 4.5], ['scope-muted', 'scope-bg', 4.5], ['scope-ch1', 'scope-bg', 4.5], ['scope-ch2', 'scope-bg', 4.5], ['console-fg', 'console-bg', 4.5], ['console-muted', 'console-bg', 4.5], ['console-input', 'console-field', 4.5], ['console-fg', 'console-field', 4.5],
  ['wire', 'wire-edge', 3],
  ['mag-cyan', 'bg', 4.5], ['mag-cyan', 'surface', 4.5],
  ['mag-lime', 'bg', 4.5], ['mag-lime', 'surface', 4.5],
  ['mag-pink', 'bg', 4.5], ['mag-pink', 'surface', 4.5],
  ['mag-green', 'bg', 4.5], ['mag-green', 'surface', 4.5],
];

describe.each([
  ['dark', dark],
  ['dark, more contrast', darkMore],
])('%s tokens', (_name, tokens) => {
  it.each(pairs)('%s on %s meets %s:1', (text, bg, min) => {
    const t = tokens[text];
    const b = tokens[bg];
    expect(t, `--${text}`).toBeDefined();
    expect(b, `--${bg}`).toBeDefined();
    expect(contrast(t!, b!)).toBeGreaterThanOrEqual(min);
  });

  it('the jumper leads stand out from the mat by their colour or their edge (3:1, non-text)', () => {
    expect(Math.max(contrast(tokens.wire!, tokens.bg!), contrast(tokens['wire-edge']!, tokens.bg!))).toBeGreaterThanOrEqual(3);
  });

  it('puts the page on brand Void and raises surfaces to Ink', () => {
    expect(tokens.bg).toBe('#000000');
    expect(tokens.surface).toBe('#121212');
  });
});

describe('the site is dark only', () => {
  const site = new URL('../../', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, site), 'utf8');

  it('declares a dark colour scheme and has no light palette', () => {
    expect(css).toMatch(/color-scheme:\s*dark;/);
    expect(css).not.toContain('prefers-color-scheme');
  });

  it('tells the browser it is black, whatever the system setting', () => {
    const base = read('src/layouts/Base.astro');
    expect(base).toContain('<meta name="color-scheme" content="dark" />');
    expect(base).toContain('<meta name="theme-color" content="#000000" />');
    expect(base).not.toContain('prefers-color-scheme');
    const manifest = JSON.parse(read('public/site.webmanifest'));
    expect(manifest.theme_color).toBe('#000000');
    expect(manifest.background_color).toBe('#000000');
  });

  it.each(['src/styles/prose.css', 'src/styles/admin-search.css', 'src/components/LessonProgress.astro', 'src/pages/admin/index.astro'])('%s has no light/dark switch', (path) => {
    expect(read(path)).not.toContain('prefers-color-scheme');
  });
});
