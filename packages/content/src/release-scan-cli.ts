/**
 * After a production build: fail unless it is a production content build with no trace of
 * staging-only material (ADR 0007).
 *   node packages/content/src/release-scan-cli.ts
 * Checks the server manifest's content set, then scans the static output for links to pages the
 * content holds but this build didn't publish (Drafts, Fixtures) and the mail sink. What's Published
 * is decided in Postgres (the admin), so the build's own manifest says which URLs are Published; the
 * files' staging set says which pages exist at all.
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
  // Every page the content files hold (Drafts and Fixtures included), less what this build published.
  const staging = (await buildContent({ contentDir: resolve(repo, 'content'), contentSet: 'staging', media: { dir: join(media, 'staging'), urlPrefix: '/media' } })).manifest.urls;
  const unpublished = unpublishedUrls(staging, manifest.urls);
  const problems = scanRelease(resolve(repo, 'apps/site/dist'), unpublished);
  if (problems.length) {
    console.error(`release scan: staging-only material in the production build:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    process.exitCode = 1;
  } else console.log(`release scan: production build, ${manifest.urls.length} Published URLs, none of ${unpublished.length} staging-only URLs, no mail sink`);
} finally {
  rmSync(media, { recursive: true, force: true });
}
