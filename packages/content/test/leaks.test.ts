import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLeaks } from '../src/leaks.ts';
import type { ServerManifest } from '../src/model.ts';

const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [],
  lessons: [],
  labs: [],
  checkpoints: { 'p/a': { questions: [{ id: 'q', kind: 'single', answer: 'x', explanation: 'Ground first, always.' }] } },
};

function out(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'hwdojo-dist-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe('findLeaks', () => {
  it('finds a Checkpoint explanation in static output', () => {
    const dir = out({ 'paths/p/a/index.html': '<p>Ground first, always.</p>', '_astro/x.js': 'ok' });
    expect(findLeaks(dir, manifest)).toEqual(['paths/p/a/index.html contains p/a question "q" explanation']);
  });

  it('passes clean output', () => {
    expect(findLeaks(out({ 'index.html': '<p>hello</p>' }), manifest)).toEqual([]);
  });
});
