import type { ItemSummary } from '@hwdojo/content';

/** Absolute URLs and structured data for the head (ADR 0005). */
export const ORIGIN = 'https://hwdojo.com';

/** The canonical form of a path: no trailing slash (except the root), no index.html. */
export function canonicalPath(pathname: string): string {
  const p = pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '');
  return p.length > 1 ? p.replace(/\/+$/, '') : '/';
}
export const absolute = (path: string) => `${ORIGIN}${path === '/' ? '/' : path}`;

export const organization = { '@type': 'Organization', name: 'hwdojo', url: `${ORIGIN}/` };

/** JSON-LD, safe inside a <script> element. */
export const jsonLd = (data: object) => JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c');

export function breadcrumbs(items: { label: string; href?: string }[], current: string) {
  const all = [{ label: 'hwdojo', href: '/' }, ...items];
  return {
    '@type': 'BreadcrumbList',
    itemListElement: all.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.label, item: absolute(c.href ?? current) })),
  };
}

export function isPathFree(items: readonly ItemSummary[]): boolean {
  return !items.some((item) => item.kind === 'lab' && item.access === 'paid');
}
