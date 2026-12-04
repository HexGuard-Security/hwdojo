import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findLeaks } from '../src/leaks.ts';
import type { ServerManifest } from '../src/model.ts';

const manifest: ServerManifest = {
  contentSet: 'test',
  urls: [], paths: [], redirects: [], termsVersion: null,
  lessons: [],
  labs: [],
  pricing: { placeholder: true, checkoutOpen: false, plans: [] },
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

  it('finds a Bench-only hint or Step body in static output', () => {
    const withLab: ServerManifest = {
      ...manifest,
      labs: [
        {
          slug: 'blink',
          status: 'published',
          access: 'free',
          board: 'arduino-uno',
          firmware: 'x',
          flag: { word: 'blink', length: 30, encoding: 'xor8:0x5A', version: 1 },
          steps: [{ slug: 's', title: 'S', hints: ['Look next to pin 13.'], html: '<p>Watch the LED blink twice.</p>' }],
          checksJs: '',
        },
      ],
    };
    const dir = out({ 'labs/blink/index.html': '<li>Look next to pin 13.</li>', 'a.js': '"Watch the LED blink twice."' });
    expect(findLeaks(dir, withLab).sort()).toEqual(['a.js contains blink Step "s" body', 'labs/blink/index.html contains blink Step "s" hint 1']);
  });

  it('passes clean output', () => {
    expect(findLeaks(out({ 'index.html': '<p>hello</p>' }), manifest)).toEqual([]);
  });
});
