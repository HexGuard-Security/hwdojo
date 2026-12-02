import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const SCANNED = new Set(['.html', '.js', '.mjs', '.json', '.txt', '.xml']);

/** The test mail sink's API. Nothing in a production build may refer to it. */
export const MAIL_SINK_PATH = '/api/test/';

/** URLs that exist in the staging content set (Drafts and Fixtures) but are not Published in production. */
export function unpublishedUrls(stagingUrls: readonly string[], productionUrls: readonly string[]): string[] {
  const published = new Set(productionUrls);
  return stagingUrls.filter((u) => !published.has(u)).sort();
}

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* files(full);
    else if (SCANNED.has(extname(name))) yield full;
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Scans a production static build for anything that must stay on staging (ADR 0007):
 * a link to a Draft or Fixture page, and any reference to the test mail sink.
 * Returns one message per problem found.
 */
export function scanRelease(outDir: string, unpublished: readonly string[]): string[] {
  // A URL counts only as a whole path: "/paths/a" must not match "/paths/a-b".
  const patterns = unpublished.map((u) => ({ url: u, re: new RegExp(`${escape(u)}(?![\\w-])`) }));
  const problems: string[] = [];
  for (const file of files(outDir)) {
    const content = readFileSync(file, 'utf8');
    const name = relative(outDir, file);
    for (const { url, re } of patterns) if (re.test(content)) problems.push(`${name} refers to ${url}, which is not Published`);
    if (content.includes(MAIL_SINK_PATH)) problems.push(`${name} refers to the test mail sink (${MAIL_SINK_PATH})`);
  }
  return problems;
}
