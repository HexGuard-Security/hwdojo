/** After `astro build`: fail if server-only content reached the static output. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { findLeaks } from './leaks.ts';
import type { ServerManifest } from './model.ts';

const repo = resolve(import.meta.dirname, '../../..');
const manifest = JSON.parse(readFileSync(resolve(repo, 'build/server-manifest.json'), 'utf8')) as ServerManifest;
const leaks = findLeaks(resolve(repo, 'apps/site/dist'), manifest);
if (leaks.length) {
  console.error(`Server-only content leaked into the static site:\n${leaks.map((l) => `  ${l}`).join('\n')}`);
  process.exit(1);
}
console.log('leak check: no server-only content in static output');
