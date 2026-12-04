import type { ArticlePage, LabPage, LessonPage, PathPage, TermPage } from '@hwdojo/content';
import { levelNames } from '../content.ts';
import type { OgCard } from './og.ts';

/** The social card for each kind of page: used by the built /og images and the admin's Exact preview (#146). */
export const pathCard = (p: PathPage): OgCard => ({ kind: 'Path', title: p.title, subtitle: `${levelNames[p.level]} · ${p.itemCount} Items` });
export const lessonCard = (l: LessonPage): OgCard => ({ kind: 'Lesson', title: l.title, subtitle: `${l.pathTitle} · ${levelNames[l.level]}` });
export const articleCard = (a: ArticlePage): OgCard => ({ kind: 'Article', title: a.title, subtitle: `${a.author} · ${a.readingMinutes} min read` });
export const termCard = (t: TermPage): OgCard => ({ kind: 'Glossary', title: t.title, subtitle: t.definition });
export const labCard = (l: LabPage): OgCard => ({ kind: l.access === 'paid' ? 'Lab · Paid' : 'Lab · Free', title: l.title, subtitle: `${l.board.name} · ${l.minutes} min`, lab: true });
