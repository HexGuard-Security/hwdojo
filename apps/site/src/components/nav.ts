import type { MessageKey } from '@hwdojo/shared';
import type { IconName } from './Icon.astro';

export type Section = 'home' | 'paths' | 'labs' | 'articles' | 'magazine' | 'arsenal' | 'pricing' | 'account';

interface SectionLink {
  id: Section;
  href: string;
  label: MessageKey;
  icon: IconName;
}

const home: SectionLink = { id: 'home', href: '/', label: 'nav.home', icon: 'home' };
const paths: SectionLink = { id: 'paths', href: '/paths', label: 'nav.paths', icon: 'paths' };
const labs: SectionLink = { id: 'labs', href: '/labs', label: 'nav.labs', icon: 'labs' };
const articles: SectionLink = { id: 'articles', href: '/articles', label: 'nav.articles', icon: 'read' };
const magazine: SectionLink = { id: 'magazine', href: '/silicon-breach', label: 'nav.magazine', icon: 'read' };
const arsenal: SectionLink = { id: 'arsenal', href: '/arsenal', label: 'nav.arsenal', icon: 'labs' };
const pricing: SectionLink = { id: 'pricing', href: '/pricing', label: 'nav.pricing', icon: 'read' };
const account: SectionLink = { id: 'account', href: '/account', label: 'nav.account', icon: 'account' };

/** The top bar's sections (the logo is Home). */
export const barSections = [paths, labs, articles, magazine, arsenal, pricing];
/** The phone tab bar keeps the four primary destinations. The masthead carries the rest. */
export const tabSections = [home, paths, labs, account];
export const moreSections = barSections.filter((s) => !tabSections.includes(s));

export const sectionInk: Record<Section, string> = {
  home: 'cyan', paths: 'cyan', labs: 'lime', articles: 'lime',
  magazine: 'lime', arsenal: 'pink', pricing: 'lime', account: 'cyan',
};

/** Which section a page belongs to, from its URL, so no page has to say so. */
export function sectionOf(pathname: string): Section | undefined {
  const p = pathname.replace(/\/+$/, '') || '/';
  if (p === '/') return 'home';
  for (const s of [paths, labs, articles, magazine, arsenal, pricing, account]) if (p === s.href || p.startsWith(`${s.href}/`)) return s.id;
  return undefined;
}
