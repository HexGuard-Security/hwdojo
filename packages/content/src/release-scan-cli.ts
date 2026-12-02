/**
 * After a production build: fail unless it is a production content build with no trace of
 * staging-only material (ADR 0007).
 *   node packages/content/src/release-scan-cli.ts
 * Checks the server manifest's content set, then scans the static output for links to Draft
 * or Fixture pages (anything the staging set has that production doesn't) and the mail sink.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildContent } from './build.ts';
import type { ServerManifest } from './model.ts';
import { scanRelease, unpublishedUrls } from './release-scan.ts';

const repo = resolve(import.meta.dirname, '../../..');
const manifest = JSON.parse(readFileSync(resolve(repo, 'build/server-manifest.json'), 'utf8')) as ServerManifest;
if (manifest.contentSet !== 'production') {
  console.error(`release scan: the server manifest is a "${manifest.contentSet}" content build, not production`);
  process.exit(1);
}

const media = mkdtempSync(join(tmpdir(), 'hwdojo-scan-media-'));
try {
  // Both sets are rebuilt from the content itself, so the scan never trusts the manifest's own URL list.
  const urlsOf = async (contentSet: 'staging' | 'production') =>
    (await buildContent({ contentDir: resolve(repo, 'content'), contentSet, media: { dir: join(media, contentSet), urlPrefix: '/media' } })).manifest.urls;
  const unpublished = unpublishedUrls(await urlsOf('staging'), await urlsOf('production'));
  const problems = scanRelease(resolve(repo, 'apps/site/dist'), unpublished);
  if (problems.length) {
    console.error(`release scan: staging-only material in the production build:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    process.exitCode = 1;
  } else console.log(`release scan: production build, ${manifest.urls.length} Published URLs, none of ${unpublished.length} staging-only URLs, no mail sink`);
} finally {
  rmSync(media, { recursive: true, force: true });
}
