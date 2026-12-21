import type { ArticlePage, LabPage, TermPage, LessonPage, Level, PathPage, SiteContent, Status } from '@hwdojo/content';
import data from './generated/content.json' with { type: 'json' };

/** The content model written by the content build just before `astro build`. */
export const content = data as SiteContent;

export const levelNames: Record<Level, string> = { CHH: 'Certified Hardware Hacker' };

export const pathBySlug = (slug: string): PathPage | undefined => content.paths.find((p) => p.slug === slug);
export const lessonsOf = (path: string): LessonPage[] => content.lessons.filter((l) => l.pathSlug === path);
export const showStatus = (status: Status) => status !== 'published';
/** Articles a Visitor is offered (#155): Published only, newest first. */
export const listedArticles = (): ArticlePage[] => content.articles.filter((a) => a.status === 'published');
/** Glossary terms a Visitor is offered (#156): Published only, A to Z. */
export const listedTerms = (): TermPage[] => content.terms.filter((t) => t.status === 'published');
export const labBySlug = (slug: string): LabPage | undefined => content.labs.find((l) => l.slug === slug);

/** The homepage can offer this Lab before sign-in only while it's published and free. */
export const firstLab = content.labs.find((lab) => lab.slug === 'blink-serial' && lab.status === 'published' && lab.access === 'free');
