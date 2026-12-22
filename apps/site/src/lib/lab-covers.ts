import type { LabPage } from '@hwdojo/content';
import covers from './lab-covers.json' with { type: 'json' };

/** The magazine-style cover of a Lab. A new Lab has none until one is made: its card shows the board. */
export function labCover(lab: LabPage) {
  const cover = covers.find(({ slug }) => slug === lab.slug);
  if (!cover) return undefined;
  // The title comes from the content. If it is reworded, it simply loses its coloured ending.
  const split = lab.title.endsWith(cover.accent) ? lab.title.length - cover.accent.length : lab.title.length;
  return { ...cover, title: [lab.title.slice(0, split), lab.title.slice(split)] as const };
}
