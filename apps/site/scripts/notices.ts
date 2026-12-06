/**
 * Open-source notices (the /open-source page): every component hwdojo is built from, with its
 * licence text verbatim. Run before each site build, so a new dependency is listed the day it lands.
 *
 * - npm packages: `pnpm licenses list --prod` for the site and the workspace packages it is made of
 *   (pnpm doesn't follow workspace packages' own dependencies, so each is named), with each
 *   package's own licence file read from node_modules.
 * - By hand (`notices/`): the RP2040 boot ROM the Bench runs, and the fonts (their OFL files).
 *
 * Writes public/notices/<slug>.txt (one per component), public/third-party-notices.txt (all of
 * them, for readers who want one file) and src/generated/notices.json (the page's list).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = ['@hwdojo/site', '@hwdojo/bench', '@hwdojo/editor', '@hwdojo/shared', '@hwdojo/content'];

export interface Notice {
  slug: string;
  name: string;
  version: string;
  license: string;
  author: string | null;
  homepage: string | null;
  description: string | null;
  /** Where the text is served. */
  file: string;
  /** No licence file in the package: the card says so and links the licence's standard text. */
  missingText: boolean;
  kind: 'package' | 'firmware' | 'font' | 'data';
}

interface PnpmPackage {
  name: string;
  versions: string[];
  paths: string[];
  license: string;
  author?: string;
  homepage?: string;
  description?: string;
}

const slugOf = (name: string) => name.replace(/^@/, '').replace(/[^a-zA-Z0-9.-]+/g, '-').toLowerCase();
const LICENCE_FILE = /^(licen[cs]e|copying|notice)(\.(md|txt|markdown|mit|bsd|apache))?$/i;

function licenceText(dir: string): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => LICENCE_FILE.test(f)).sort();
  if (!files.length) return null;
  return files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n');
}

function packages(): { notice: Notice; text: string }[] {
  const args = [...WORKSPACE.flatMap((p) => ['--filter', p]), 'licenses', 'list', '--prod', '--json'];
  const out = execFileSync('pnpm', args, { cwd: site, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  const byLicence = JSON.parse(out) as Record<string, PnpmPackage[]>;
  const seen = new Map<string, { notice: Notice; text: string }>();
  for (const [license, list] of Object.entries(byLicence)) {
    for (const p of list) {
      if (p.name.startsWith('@hwdojo/') || seen.has(p.name)) continue;
      const text = p.paths.map(licenceText).find((t) => t !== null) ?? null;
      const slug = slugOf(p.name);
      const header = `${p.name} ${p.versions.join(', ')}\nLicence: ${license}${p.homepage ? `\n${p.homepage}` : ''}`;
      seen.set(p.name, {
        notice: {
          slug,
          name: p.name,
          version: p.versions.join(', '),
          license,
          author: p.author ?? null,
          homepage: p.homepage ?? null,
          description: p.description ?? null,
          file: `/notices/${slug}.txt`,
          missingText: text === null,
          kind: 'package',
        },
        text: `${header}\n\n${text ?? `This package ships no licence file. It is published under ${license}${p.author ? ` by ${p.author}` : ''}; the licence's standard text is at https://spdx.org/licenses/${license}.html`}\n`,
      });
    }
  }
  return [...seen.values()];
}

function byHand(): { notice: Notice; text: string }[] {
  const boot = readFileSync(join(site, 'notices', 'rp2040-bootrom.txt'), 'utf8');
  const fonts = [
    { slug: 'atkinson-hyperlegible-next', name: 'Atkinson Hyperlegible Next', file: 'OFL-atkinson-hyperlegible-next.txt', homepage: 'https://github.com/googlefonts/atkinson-hyperlegible-next' },
    { slug: 'atkinson-hyperlegible-mono', name: 'Atkinson Hyperlegible Mono', file: 'OFL-atkinson-hyperlegible-mono.txt', homepage: 'https://github.com/googlefonts/atkinson-hyperlegible-next-mono' },
  ];
  return [
    {
      notice: {
        slug: 'rp2040-bootrom',
        name: 'RP2040 boot ROM',
        version: 'B1',
        license: 'BSD-3-Clause',
        author: 'Raspberry Pi (Trading) Ltd.',
        homepage: 'https://github.com/raspberrypi/pico-bootrom',
        description: 'The boot ROM the Bench’s RP2040 boards start from (without the mufplib files).',
        file: '/notices/rp2040-bootrom.txt',
        missingText: false,
        kind: 'firmware',
      },
      text: boot,
    },
    {
      notice: {
        slug: 'world-atlas',
        name: 'world-atlas (Natural Earth)',
        version: '2.0.2',
        license: 'ISC',
        author: 'Michael Bostock',
        homepage: 'https://github.com/topojson/world-atlas',
        description: 'The country shapes on the admin Overview’s world map, from Natural Earth (public domain).',
        file: '/notices/world-atlas.txt',
        missingText: false,
        kind: 'data',
      },
      text: readFileSync(join(site, 'notices', 'world-atlas.txt'), 'utf8'),
    },
    ...fonts.map((f) => ({
      notice: {
        slug: f.slug,
        name: f.name,
        version: '',
        license: 'OFL-1.1',
        author: null,
        homepage: f.homepage,
        description: 'The typeface the site is set in.',
        file: `/notices/${f.slug}.txt`,
        missingText: false,
        kind: 'font' as const,
      },
      text: readFileSync(join(site, 'public', 'fonts', f.file), 'utf8'),
    })),
  ];
}

const all = [...byHand(), ...packages().sort((a, b) => a.notice.name.localeCompare(b.notice.name))];
const dir = join(site, 'public', 'notices');
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
for (const { notice, text } of all) writeFileSync(join(dir, `${notice.slug}.txt`), text);
const rule = `\n${'-'.repeat(70)}\n`;
writeFileSync(
  join(site, 'public', 'third-party-notices.txt'),
  `Open-source software in hwdojo\n==============================\n\nhwdojo is built from the software below. Each is used under its licence, reproduced here.\nThe same list, one card per component: https://hwdojo.com/open-source\n${rule}${all.map((a) => a.text.trim()).join(rule)}\n`,
);
mkdirSync(join(site, 'src', 'generated'), { recursive: true });
writeFileSync(join(site, 'src', 'generated', 'notices.json'), JSON.stringify(all.map((a) => a.notice)));
console.log(`notices: ${all.length} components`);
