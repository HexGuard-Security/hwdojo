import type { LabPage, PathPage } from '@hwdojo/content';
import labs from './lab-covers.json' with { type: 'json' };
import paths from './path-covers.json' with { type: 'json' };

/** The title comes from the content. If it is reworded, it simply loses its coloured ending. */
function split(title: string, accent: string) {
  const at = title.endsWith(accent) ? title.length - accent.length : title.length;
  return [title.slice(0, at), title.slice(at)] as const;
}

/** Magazine-style covers. A new Lab or Path has none until one is made: its card shows the board. */
export function labCover(lab: LabPage) {
  const cover = labs.find(({ slug }) => slug === lab.slug);
  return cover && { ...cover, title: split(lab.title, cover.accent) };
}
export function pathCover(path: PathPage) {
  const cover = paths.find(({ slug }) => slug === path.slug);
  return cover && { ...cover, title: split(path.title, cover.accent) };
}
