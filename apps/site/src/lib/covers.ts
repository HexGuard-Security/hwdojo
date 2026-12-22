import type { LabPage, PathPage } from '@hwdojo/content';
import labs from './lab-covers.json' with { type: 'json' };
import pages from './page-covers.json' with { type: 'json' };
import paths from './path-covers.json' with { type: 'json' };

/**
 * A headline in two parts: the second is the coloured one. With no `accent` (or one the title no
 * longer ends with) the split is worked out: what follows a colon, otherwise the last half of the words.
 */
export function splitTitle(title: string, accent?: string): readonly [string, string] {
  if (accent && title.endsWith(accent)) return [title.slice(0, -accent.length), accent];
  const colon = title.lastIndexOf(': ');
  if (colon > 0) return [title.slice(0, colon + 2), title.slice(colon + 2)];
  const words = title.split(' ');
  if (words.length < 2) return ['', title];
  const from = words.slice(0, Math.ceil(words.length / 2)).join(' ').length + 1;
  return [title.slice(0, from), title.slice(from)];
}

/** Covers made by hand. If content is reworded, its title only loses its coloured ending. */
function split(title: string, accent: string) {
  return title.endsWith(accent) ? splitTitle(title, accent) : ([title, ''] as const);
}

/** A new Lab or Path has no cover until one is made: its card shows the board. */
export function labCover(lab: Pick<LabPage, 'slug' | 'title'>) {
  const cover = labs.find(({ slug }) => slug === lab.slug);
  return cover && { ...cover, title: split(lab.title, cover.accent) };
}
export function pathCover(path: Pick<PathPage, 'slug' | 'title'>) {
  const cover = paths.find(({ slug }) => slug === path.slug);
  return cover && { ...cover, title: split(path.title, cover.accent) };
}

export interface CoverPhoto {
  colour: string;
  by: string;
  link: string;
  src: string;
  srcset: string;
}
const photo = (folder: string, cover: { slug: string; colour: string; by: string; link: string }, small: number, large: number): CoverPhoto => {
  const file = (size: number) => `/images/${folder}/${cover.slug}-${size}.webp`;
  return { colour: cover.colour, by: cover.by, link: cover.link, src: file(small), srcset: `${file(small)} ${small}w, ${file(large)} ${large}w` };
};

/** The photo for a page's cover: a page of its own (page-covers.json), or the one its Path or Lab uses. */
export function pagePhoto(slug: string): CoverPhoto {
  const cover = pages.find((page) => page.slug === slug);
  if (!cover) throw new Error(`No page cover called ${slug}`);
  return photo('pages', cover, 800, 1600);
}
export function pathPhoto(slug: string): CoverPhoto | undefined {
  const cover = paths.find((path) => path.slug === slug);
  return cover && photo('paths', cover, 640, 1280);
}
export function labPhoto(slug: string): CoverPhoto | undefined {
  const cover = labs.find((lab) => lab.slug === slug);
  return cover && photo('labs', cover, 480, 960);
}
