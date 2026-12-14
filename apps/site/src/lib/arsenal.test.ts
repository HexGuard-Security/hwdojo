import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PRACTICE_TARGETS } from './arsenal.ts';

const LABS = new URL('../../../../content/labs/', import.meta.url);

/** Each Lab's slug and the Board it runs on, from its lab.md front matter. */
function boards(): Map<string, string> {
  const out = new Map<string, string>();
  for (const slug of readdirSync(LABS)) {
    const file = new URL(`${slug}/lab.md`, LABS);
    if (!existsSync(file)) continue;
    const md = readFileSync(file, 'utf8');
    const board = /^board:\s*(\S+)/m.exec(md)?.[1];
    if (board) out.set(slug, board);
  }
  return out;
}

describe('practice targets', () => {
  const byLab = boards();

  it('lists only Labs that run on that Board', () => {
    for (const { id, labs } of PRACTICE_TARGETS) {
      for (const slug of labs) expect(byLab.get(slug), `${slug} on ${id}`).toBe(id);
    }
  });

  it('lists every Lab whose Board has a practice target', () => {
    const ids = new Set<string>(PRACTICE_TARGETS.map((p) => p.id));
    for (const [slug, board] of byLab) {
      if (!ids.has(board)) continue;
      const target = PRACTICE_TARGETS.find((p) => p.id === board);
      expect(target?.labs as readonly string[], `${slug} on ${board}`).toContain(slug);
    }
  });
});
