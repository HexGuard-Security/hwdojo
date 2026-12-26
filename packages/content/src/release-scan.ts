import { lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { buildContent } from './build.ts';
import { filesSource } from './source.ts';

const SCANNED = new Set(['.html', '.js', '.mjs', '.json', '.txt', '.xml']);

/** The test mail sink's API. Nothing in a production build may refer to it. */
export const MAIL_SINK_PATH = '/api/test/';

/**
 * Every page URL the content files hold, each once: the staging set's (Drafts included) and the
 * test set's (Fixtures included). After the root catalogue and Paths move, only Fixtures
 * supply a catalogue. Both builds still validate the remaining files and write media under `mediaDir`.
 */
export async function knownUrls(contentDir: string, mediaDir: string): Promise<string[]> {
  const urls = new Set<string>();
  const catalogue = lstatSync(join(contentDir, 'catalogue.yaml'), { throwIfNoEntry: false });
  const paths = lstatSync(join(contentDir, 'paths'), { throwIfNoEntry: false });
  if (catalogue && !paths) throw new Error('paths missing alongside catalogue.yaml');
  if (paths && !catalogue) throw new Error('catalogue.yaml missing alongside paths');

  for (const contentSet of ['staging', 'test'] as const) {
    const source = filesSource(contentDir, contentSet);
    if (!catalogue && !paths) {
      source.catalogues = () => {
        if (contentSet === 'staging') return [];
        const name = 'fixtures/catalogue.yaml';
        return [{ name, text: readFileSync(join(contentDir, name), 'utf8') }];
      };
    }
    const { manifest } = await buildContent({ contentDir, contentSet, source, media: { dir: join(mediaDir, contentSet), urlPrefix: '/media' } });
    for (const url of manifest.urls) urls.add(url);
  }
  return [...urls];
}

/** URLs the content files hold (Drafts and Fixtures included) but production doesn't publish. */
export function unpublishedUrls(known: readonly string[], productionUrls: readonly string[]): string[] {
  const published = new Set(productionUrls);
  return known.filter((u) => !published.has(u)).sort();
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
 * Scans a production static build for anything that must stay out of production (ADR 0007):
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
