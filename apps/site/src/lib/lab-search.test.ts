import { expect, it } from 'vitest';
import { labSearchTerms } from './lab-search.ts';

const lab = {
  title: 'Signal tracing',
  summary: 'Follow a wire',
  board: { id: 'demo', name: 'Demo Board', mcu: 'Chip42' },
  tools: [],
};

it('includes every cover word alongside the title and board in Lab searches', () => {
  const line = 'Three voltages on one header. Which is safe?';
  const terms = labSearchTerms(lab, line).toLowerCase();
  for (const query of [...line.split(/\s+/), lab.title, lab.board.name]) {
    expect(terms).toContain(query.toLowerCase());
  }
  expect(terms).not.toContain('zzzxqv');
});

it('keeps the original terms for a Lab without a cover', () => {
  expect(labSearchTerms(lab)).toBe('Signal tracing Follow a wire Demo Board Chip42');
});
