import type { ArticlePage, LabPage, LessonPage, PathPage, TermPage } from '@hwdojo/content';

/**
 * What the server hands the Exact preview routes (#146) as Astro locals: the item as Publish would
 * build it right now, or why it can't be built.
 */
export type Preview =
  | { kind: 'lesson'; lesson: LessonPage; path: PathPage | undefined }
  | { kind: 'path'; path: PathPage }
  | { kind: 'article'; article: ArticlePage }
  | { kind: 'term'; term: TermPage }
  | { kind: 'lab'; lab: LabPage }
  | { kind: 'problems'; title: string; problems: string[] };
export const previewOf = (locals: unknown): Preview | undefined => (locals as { preview?: Preview }).preview;

/**
 * The address the page is rendered for: its live address, also in the Exact preview (whose own
 * address is the admin's), so canonical links, breadcrumbs and the current section are exact.
 */
export function pagePath(locals: unknown, url: URL): string {
  const preview = previewOf(locals);
  if (preview?.kind === 'lesson') return preview.lesson.url;
  if (preview?.kind === 'path') return preview.path.url;
  if (preview?.kind === 'article') return preview.article.url;
  if (preview?.kind === 'term') return preview.term.url;
  if (preview?.kind === 'lab') return preview.lab.url;
  return url.pathname;
}
