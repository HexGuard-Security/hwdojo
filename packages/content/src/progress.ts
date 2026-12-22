import type { ItemSummary, PathPage } from './model.ts';

export type ItemState = 'not-started' | 'in-progress' | 'complete';

/** A Learner's Progress on one Item, as the server reports it. */
export interface ItemProgress {
  kind: 'lesson' | 'lab';
  slug: string;
  state: Exclude<ItemState, 'not-started'>;
}

export interface Tally {
  requiredDone: number;
  requiredTotal: number;
  complete: boolean;
}

export interface PathProgress extends Tally {
  modules: (Tally & { slug: string })[];
  stateOf(item: ItemSummary): ItemState;
  /** Where Continue goes: the first unfinished required Item, else the first unfinished Item, else null. */
  next: ItemSummary | null;
}

/**
 * Module and Path completion are always derived from Item Progress, never stored.
 * Optional Items never count. Order is a suggestion: nothing here gates anything.
 */
export function deriveProgress(path: Pick<PathPage, 'modules'>, progress: ItemProgress[]): PathProgress {
  const key = (kind: string, slug: string) => `${kind}:${slug}`;
  const states = new Map(progress.map((p) => [key(p.kind, p.slug), p.state]));
  const stateOf = (item: ItemSummary): ItemState => states.get(key(item.kind, item.slug)) ?? 'not-started';
  const tally = (items: ItemSummary[]): Tally => {
    const required = items.filter((i) => !i.optional);
    const done = required.filter((i) => stateOf(i) === 'complete').length;
    return { requiredDone: done, requiredTotal: required.length, complete: required.length > 0 && done === required.length };
  };
  const all = path.modules.flatMap((m) => m.items);
  const unfinished = all.filter((i) => stateOf(i) !== 'complete');
  return {
    ...tally(all),
    modules: path.modules.map((m) => ({ slug: m.slug, ...tally(m.items) })),
    stateOf,
    next: unfinished.find((i) => !i.optional) ?? unfinished[0] ?? null,
  };
}
