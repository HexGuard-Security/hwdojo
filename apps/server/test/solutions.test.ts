import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BenchCore, type Checks, type Solution, loadHex, runSolution } from '@hwdojo/bench';
import { buildContent } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { normaliseSubmission } from '@hwdojo/shared/flags';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Flags } from '../src/flags/service.ts';
import { useTestDatabase } from './test-database.ts';

/**
 * Every Lab is solvable: patch a Learner's Flag in the way the server does, boot
 * it, run the Lab's solution.ts, require every Step to be met in order, and have
 * the server's verifier accept the recovered Flag.
 */
const database = useTestDatabase();
const contentDir = resolve(import.meta.dirname, '../../../content');
const { manifest } = await buildContent({
  contentDir,
  contentSet: 'test',
  media: { dir: mkdtempSync(join(tmpdir(), 'hwdojo-media-')), urlPrefix: '/media' },
});

// Labs on a busy board (the CAN node polls its controller) take several seconds of emulation each.
describe('Lab solutions', { timeout: 60_000 }, () => {
  for (const lab of manifest.labs) {
    it(`${lab.slug}: the solution recovers the Learner's Flag and meets every Step in order`, async () => {
      const flags = new Flags(database.current.db, 'solution-test-key', fixedClock(new Date('2026-12-01T00:00:00Z')));
      const file = resolve(contentDir, lab.firmware);
      // Intel HEX for the AVR Labs; a raw flash image (from 0x10000000) for the RP2040 Labs.
      const image = lab.firmware.endsWith('.hex') ? new Uint8Array(loadHex(readFileSync(file, 'utf8')).buffer) : new Uint8Array(readFileSync(file));
      const patched = flags.patchedImage(image, 'solver-account', lab);

      const core = new BenchCore();
      core.handle({ type: 'boot', board: lab.board, firmware: { format: 'bin', data: Buffer.from(patched).toString('base64') } });
      const checks = ((await import(`data:text/javascript;base64,${Buffer.from(lab.checksJs).toString('base64')}`)) as { default: Checks }).default;
      // The Lab's folder (content/labs/<slug> or, for Fixtures, content/fixtures/labs/<slug>), from its firmware path.
      const labDir = /^(.*labs\/[^/]+)\//.exec(lab.firmware)?.[1] ?? `labs/${lab.slug}`;
      const solution = ((await import(pathToFileURL(resolve(contentDir, labDir, 'solution.ts')).href)) as { default: Solution }).default;

      const result = await runSolution(core, checks, solution);
      expect(normaliseSubmission(result.flag)).toBe(flags.flagBody('solver-account', lab));
      expect(result.acceptFlag()).toEqual(lab.steps.map((s) => s.slug));
    });
  }
});
