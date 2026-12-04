import type { SitePageId } from '@hwdojo/content';
import { t } from '@hwdojo/shared';
import { content } from '../content.ts';

/**
 * The site's own pages in search results (spec #139, ticket #157): each page's defaults, and the
 * overrides set in the admin's Search & links section, which take effect through a content Release.
 */
export const siteSearchDefaults: Record<SitePageId, { title: string; description: string }> = {
  home: { title: t('landing.title'), description: t('landing.description') },
  paths: { title: `${t('paths.title')} · hwdojo`, description: t('paths.description') },
  labs: { title: `${t('labs.title')} · hwdojo`, description: t('labs.description') },
  articles: { title: `${t('articles.title')} · hwdojo`, description: t('articles.description') },
  glossary: { title: `${t('glossary.title')} · hwdojo`, description: t('glossary.description') },
  pricing: { title: `${t('pricing.title')} · hwdojo`, description: t('pricing.description') },
};

export function siteSearch(page: SitePageId): { title: string; description: string } {
  const o = content.sitePages?.[page] ?? {};
  return { title: o.title ?? siteSearchDefaults[page].title, description: o.description ?? siteSearchDefaults[page].description };
}
