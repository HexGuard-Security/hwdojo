import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ContentBuildError } from '../src/problems.ts';
import { build, imageWithPlaceholder, labFiles, lessonMd, oneModule, pathMd, tree, validTree } from './tree.ts';

async function errorsOf(files: Record<string, string | Buffer>, set: 'production' | 'test' = 'test'): Promise<string[]> {
  try {
    await build(tree(files), set);
  } catch (e) {
    if (e instanceof ContentBuildError) return e.problems.filter((p) => p.severity === 'error').map((p) => `${p.file}: ${p.message}`);
    throw e;
  }
  return [];
}

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100"/></svg>';

describe('a valid tree', () => {
  it('builds the catalogue, Path pages and Lesson pages', async () => {
    const { content, manifest } = await build(tree(validTree()));
    expect(content.catalogue.find((c) => c.level === 'CHH')?.paths.map((p) => p.slug)).toEqual(['p']);
    const path = content.paths[0];
    expect(path).toMatchObject({ slug: 'p', url: '/paths/p', moduleCount: 1, itemCount: 2 });
    expect(path?.modules[0]?.items.map((i) => [i.slug, i.url, i.minutes])).toEqual([
      ['a', '/paths/p/a', 5],
      ['b', '/paths/p/b', 5],
    ]);
    const a = content.lessons.find((l) => l.slug === 'a');
    expect(a).toMatchObject({ moduleTitle: 'Basics', previous: null, next: { title: 'Lesson B', url: '/paths/p/b' } });
    expect(manifest).toEqual({
      contentSet: 'test',
      urls: ['/paths/p', '/paths/p/a', '/paths/p/b'],
      termsVersion: null,
      redirects: [],
      paths: [
        {
          slug: 'p',
          title: expect.any(String),
          status: 'published',
          items: [expect.objectContaining({ kind: 'lesson', slug: 'a', optional: false }), expect.objectContaining({ kind: 'lesson', slug: 'b', optional: false })],
        },
      ],
      lessons: [
        { path: 'p', lesson: 'a', status: 'published', hasCheckpoint: false },
        { path: 'p', lesson: 'b', status: 'published', hasCheckpoint: false },
      ],
      labs: [],
      pricing: { placeholder: true, checkoutOpen: false, plans: [] },
      checkpoints: {},
    });
  });

  it('renders the directive set, code, links and SVG figures', async () => {
    const body = [
      ':::note',
      'Check the **pinout** first.',
      ':::',
      '',
      'Press :kbd[Ctrl+C] at 10:30 to stop.',
      '',
      '::figure[The UART header]{src="./header.svg" alt="Four pins labelled TX, RX, GND and VCC"}',
      '',
      'See [the next Lesson](lesson:p/b) and [this Path](path:p).',
      '',
      '```c',
      'int main(void) { return 0; }',
      '```',
    ].join('\n');
    const root = tree(validTree({ 'paths/p/lessons/a/index.md': lessonMd(body), 'paths/p/lessons/a/header.svg': svg }));
    const { content } = await build(root);
    const html = content.lessons.find((l) => l.slug === 'a')?.html ?? '';
    expect(html).toContain('<aside class="callout callout-note" role="note"><p class="callout-title"><strong>Note</strong></p>');
    expect(html).toContain('<kbd>Ctrl+C</kbd> at 10:30');
    expect(html).toMatch(/<figure><img src="\/media\/[0-9a-f]{12}\.svg" alt="Four pins labelled TX, RX, GND and VCC" width="200" height="100" loading="lazy" decoding="async"><figcaption>The UART header<\/figcaption><\/figure>/);
    expect(html).toContain('href="/paths/p/b"');
    expect(html).toContain('href="/paths/p"');
    expect(html).toContain('<pre class="shiki shiki-themes github-light-default github-dark-default"');
    expect(readdirSync(join(root, '.out-media'))).toHaveLength(1);
  });

  it('turns raster figures into AVIF and WebP at responsive widths', async () => {
    const png = await sharp({ create: { width: 1000, height: 500, channels: 3, background: '#2f55d4' } }).png().toBuffer();
    const root = tree(
      validTree({
        'paths/p/lessons/a/index.md': lessonMd('::figure[A board]{src="./board.png" alt="A blue board"}'),
        'paths/p/lessons/a/board.png': png,
      }),
    );
    const { content } = await build(root);
    const html = content.lessons.find((l) => l.slug === 'a')?.html ?? '';
    expect(html).toMatch(/<picture><source type="image\/avif" srcset="\/media\/\w{12}-480\.avif 480w, \/media\/\w{12}-960\.avif 960w, \/media\/\w{12}-1000\.avif 1000w"/);
    expect(html).toMatch(/<img src="\/media\/\w{12}-1000\.webp" alt="A blue board" width="1000" height="500" loading="lazy"/);
    expect(readdirSync(join(root, '.out-media')).sort()).toHaveLength(6);
  });

  it('drops raw HTML from Markdown', async () => {
    const { content } = await build(tree(validTree({ 'paths/p/lessons/a/index.md': lessonMd('Hi <script>alert(1)</script> there') })));
    expect(content.lessons.find((l) => l.slug === 'a')?.html).not.toContain('<script');
  });

  it('warns about http:// links without failing', async () => {
    const result = await build(tree(validTree({ 'paths/p/lessons/a/index.md': lessonMd('[old](http://example.com)') })));
    expect(result.warnings.map((w) => w.message)).toEqual([expect.stringContaining('Insecure link http://example.com')]);
  });
});

describe('content sets and status', () => {
  const files = validTree({
    'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'c') }),
    'paths/p/lessons/c/index.md': lessonMd('Draft.', { status: 'draft', title: 'Lesson C' }),
    'paths/p/lessons/old/index.md': lessonMd('Old.', { status: 'retired', title: 'Old Lesson' }),
    'catalogue.yaml': 'CHH:\n  - p\n  - wip\n',
    'paths/wip/path.md': pathMd({ status: 'draft', modules: oneModule('x') }),
    'paths/wip/lessons/x/index.md': lessonMd('X.', { status: 'draft' }),
    'fixtures/catalogue.yaml': 'CHH:\n  - fx\n',
    'fixtures/paths/fx/path.md': pathMd({ modules: oneModule('y') }),
    'fixtures/paths/fx/lessons/y/index.md': lessonMd('Y.'),
  });

  it('production leaves out Fixtures and Drafts', async () => {
    const { content, manifest } = await build(tree(files), 'production');
    expect(content.paths.map((p) => p.slug)).toEqual(['p']);
    expect(content.paths[0]?.modules[0]?.items.map((i) => i.slug)).toEqual(['a', 'b']);
    expect(manifest.urls).toEqual(['/paths/p', '/paths/p/a', '/paths/p/b', '/paths/p/old']);
    expect(manifest.lessons.map((l) => l.lesson)).toEqual(['a', 'b', 'old']);
    expect(manifest.contentSet).toBe('production');
  });

  it('staging leaves out Fixtures (they are the test suites’ own content)', async () => {
    const { content } = await build(tree(files), 'staging');
    expect(content.paths.map((p) => p.slug).sort()).toEqual(['p', 'wip']);
  });

  it('test includes Fixtures and Drafts', async () => {
    const { content } = await build(tree(files), 'test');
    expect(content.paths.map((p) => p.slug).sort()).toEqual(['fx', 'p', 'wip']);
    // One certification: every Path is in CHH, the real ones first, then the Fixtures.
    expect(content.catalogue.map((c) => [c.level, c.paths.map((p) => p.slug)])).toEqual([['CHH', ['p', 'wip', 'fx']]]);
    const items = content.paths.find((p) => p.slug === 'p')?.modules[0]?.items;
    expect(items?.map((i) => [i.slug, i.status])).toEqual([
      ['a', 'published'],
      ['b', 'published'],
      ['c', 'draft'],
    ]);
  });

  it('builds a Retired Lesson page outside the Path navigation', async () => {
    const { content } = await build(tree(files));
    expect(content.lessons.find((l) => l.slug === 'old')).toMatchObject({ status: 'retired', moduleTitle: null, previous: null, next: null });
  });
});

const checkpointYaml = `questions:
  - id: baud
    kind: short
    prompt: What baud rate does the console use?
    accepted: [115200, "115 200"]
    explanation: The console prints readable text only at 115200 baud.
  - id: ground
    kind: single
    prompt: Which pin do you connect first?
    options:
      - { id: gnd, text: GND }
      - { id: tx, text: TX }
    answer: gnd
    explanation: Connect ground first so both sides share a reference.
  - id: signals
    kind: multiple
    prompt: Which pins carry UART data?
    options:
      - { id: tx, text: TX }
      - { id: rx, text: RX }
      - { id: vcc, text: VCC }
    answer: [tx, rx]
    explanation: TX and RX carry data; VCC is power.
`;

describe('Checkpoints', () => {
  it('publish prompts and options, and keep answers and explanations server-only', async () => {
    const { content, manifest } = await build(tree(validTree({ 'paths/p/lessons/a/checkpoint.yaml': checkpointYaml })));
    const lesson = content.lessons.find((l) => l.slug === 'a');
    expect(lesson?.checkpoint?.questions).toEqual([
      { id: 'baud', kind: 'short', prompt: 'What baud rate does the console use?' },
      { id: 'ground', kind: 'single', prompt: 'Which pin do you connect first?', options: [{ id: 'gnd', text: 'GND' }, { id: 'tx', text: 'TX' }] },
      {
        id: 'signals',
        kind: 'multiple',
        prompt: 'Which pins carry UART data?',
        options: [{ id: 'tx', text: 'TX' }, { id: 'rx', text: 'RX' }, { id: 'vcc', text: 'VCC' }],
      },
    ]);
    expect(JSON.stringify(content)).not.toContain('explanation');
    expect(JSON.stringify(content)).not.toContain('accepted');
    expect(manifest.checkpoints['p/a']?.questions.map((q) => q.id)).toEqual(['baud', 'ground', 'signals']);
    expect(manifest.checkpoints['p/a']?.questions[0]).toEqual({
      id: 'baud',
      kind: 'short',
      accepted: ['115200', '115 200'],
      explanation: 'The console prints readable text only at 115200 baud.',
    });
    expect(manifest.lessons.find((l) => l.lesson === 'a')?.hasCheckpoint).toBe(true);
  });
});

describe('Labs', () => {
  it('publish a Lab page with public Step titles, and the firmware location in the manifest', async () => {
    const { content, manifest } = await build(tree(validTree(labFiles('blink'))));
    expect(content.labs).toEqual([
      expect.objectContaining({
        slug: 'blink',
        url: '/labs/blink',
        benchUrl: '/labs/blink/bench',
        board: { id: 'arduino-uno', name: 'Arduino Uno', mcu: 'ATmega328P' },
        steps: [
          { slug: 'first-step', title: 'First step' },
          { slug: 'second-step', title: 'Second step' },
        ],
      }),
    ]);
    expect(JSON.stringify(content)).not.toContain('Do the thing.');
    expect(JSON.stringify(content)).not.toContain('A hint.');
    expect(manifest.labs).toEqual([
      {
        slug: 'blink',
        title: expect.any(String),
        status: 'published',
        access: 'free',
        board: 'arduino-uno',
        firmware: 'labs/blink/firmware/image.bin',
        flag: { word: 'blink', length: 30, encoding: 'xor8:0x5A', version: 1 },
        steps: [
          { slug: 'first-step', title: 'First step', hints: ['A hint.'], html: '<p>Do the thing.</p>' },
          { slug: 'second-step', title: 'Second step', hints: [], html: '<p>Do the next thing.</p>' },
        ],
        checksJs: expect.stringContaining('first-step'),
      },
    ]);
    expect(manifest.urls).toContain('/labs/blink');
  });

  it('can be Items in a Path', async () => {
    const files = validTree({ ...labFiles('blink'), 'paths/p/path.md': pathMd({ modules: `${oneModule('a', 'b')}\n      - lab: blink` }) });
    const { content } = await build(tree(files));
    expect(content.paths[0]?.modules[0]?.items.at(-1)).toEqual({
      kind: 'lab',
      slug: 'blink',
      title: 'Lab blink',
      minutes: 15,
      status: 'published',
      optional: false,
      url: '/labs/blink',
      access: 'free',
    });
    const b = content.lessons.find((l) => l.slug === 'b');
    expect(b?.next).toEqual({ title: 'Lab blink', url: '/labs/blink' });
  });

  it('a Draft Path may list a Draft Lab, and production ignores both', async () => {
    const files = validTree({
      ...labFiles('wip', { status: 'draft' }),
      'catalogue.yaml': 'CHH:\n  - p\n  - draft-path\n',
      'paths/draft-path/path.md': pathMd({ status: 'draft', modules: `${oneModule('x')}\n      - lab: wip` }),
      'paths/draft-path/lessons/x/index.md': lessonMd('X', { status: 'draft' }),
    });
    expect((await build(tree(files), 'production')).content.paths.map((p) => p.slug)).toEqual(['p']);
    expect((await build(tree(files), 'staging')).content.paths.map((p) => p.slug).sort()).toEqual(['draft-path', 'p']);
  });

  it('a Draft Lab is left out of production', async () => {
    const { content } = await build(tree(validTree(labFiles('wip', { status: 'draft' }))), 'production');
    expect(content.labs).toEqual([]);
  });
});

describe('Retired and Draft items in Modules (retiring in the admin can\'t edit the Path, #144)', () => {
  it('leaves a Retired Lesson or Lab still listed out of its Module, with a warning', async () => {
    const files = validTree({
      ...labFiles('old', { status: 'retired' }),
      'paths/p/path.md': pathMd({ modules: `${oneModule('a', 'b')}\n      - lab: old` }),
      'paths/p/lessons/b/index.md': lessonMd('B', { status: 'retired' }),
    });
    const { content, warnings } = await build(tree(files));
    expect(content.paths[0]?.modules[0]?.items.map((i) => i.slug)).toEqual(['a']);
    expect(warnings.map((w) => w.message)).toEqual(expect.arrayContaining(['Lesson "b" is Retired, so it is left out of its Module', 'Lab "old" is Retired, so it is left out of its Module']));
  });

  it('leaves out a Module whose Items are all Drafts in production, and shows it in test', async () => {
    const files = validTree({
      'paths/p/path.md': pathMd({ modules: `${oneModule('a', 'b')}\n  - slug: later\n    title: Later\n    items:\n      - lesson: c` }),
      'paths/p/lessons/c/index.md': lessonMd('Coming.', { status: 'draft' }),
    });
    expect((await build(tree(files), 'production')).content.paths[0]!.modules.map((m) => m.slug)).toEqual(['basics']);
    expect((await build(tree(files), 'test')).content.paths[0]!.modules.map((m) => m.slug)).toEqual(['basics', 'later']);
  });

  it('lets a Draft Lesson sit outside every Module (it is added when its Path is edited)', async () => {
    const { content } = await build(tree(validTree({ 'paths/p/lessons/new/index.md': lessonMd('New.', { status: 'draft' }) })), 'test');
    expect(content.lessons.map((l) => l.slug)).toContain('new');
  });
});

describe('the build fails on', () => {
  const cases: [string, Record<string, string | Buffer>, string][] = [
    ['invalid frontmatter', validTree({ 'paths/p/lessons/a/index.md': '---\ntitle: X\nsummary: S\nstatus: published\n---\nBody' }), 'paths/p/lessons/a/index.md: minutes'],
    ['a Published Path missing from the catalogue', validTree({ 'catalogue.yaml': 'CHH: []\n' }), 'paths/p/path.md: Published Path is missing from catalogue.yaml'],
    ['a catalogue entry for a Path that does not exist', validTree({ 'catalogue.yaml': 'CHH:\n  - p\n  - ghost\n' }), 'catalogue.yaml: Path "ghost" does not exist'],
    ['a catalogue key other than the one certification', validTree({ 'catalogue.yaml': 'CHHP:\n  - p\n' }), 'catalogue.yaml'],
    ['a Path at a level that no longer exists', validTree({ 'paths/p/path.md': pathMd({ level: 'CHHP', modules: oneModule('a', 'b') }) }), 'level'],
    ['a Path listed twice', validTree({ 'catalogue.yaml': 'CHH:\n  - p\n  - p\n' }), 'Path "p" is listed more than once'],
    ['a Lesson in no Module', validTree({ 'paths/p/lessons/z/index.md': lessonMd() }), 'paths/p/lessons/z/index.md: Lesson is not listed in any Module'],
    ['a Lesson listed twice', validTree({ 'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'a') }) }), 'Lesson is listed more than once'],
    ['a Module Item that does not exist', validTree({ 'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'nope') }) }), 'Lesson "nope" does not exist in this Path'],
    ['a Lab Item (no Labs exist yet)', validTree({ 'paths/p/path.md': pathMd({ modules: `${oneModule('a', 'b')}\n      - lab: blink` }) }), 'Lab "blink" does not exist'],
    [
      'a Published Path with no Published required Items',
      validTree({
        'paths/p/path.md': pathMd({ modules: '  - slug: m\n    title: M\n    items:\n      - lesson: a\n        optional: true\n      - lesson: b\n        optional: true' }),
      }),
      'Published Path has no Published required Items',
    ],
    ['a broken internal link', validTree({ 'paths/p/lessons/a/index.md': lessonMd('[x](lesson:p/missing)') }), 'Link lesson:p/missing: Lesson "p/missing" does not exist'],
    ['an article: link to an Article that does not exist yet', validTree({ 'paths/p/lessons/a/index.md': lessonMd('[x](article:soon)') }), 'Link article:soon: Article "soon" does not exist'],
    ['a relative link', validTree({ 'paths/p/lessons/a/index.md': lessonMd('[x](../b)') }), 'use lesson:, path:, lab:, article: or term: references'],
    ['a figure without alt text', validTree({ 'paths/p/lessons/a/index.md': lessonMd('::figure[Cap]{src="./i.svg"}'), 'paths/p/lessons/a/i.svg': svg }), 'figure ./i.svg needs a non-empty alt attribute'],
    ['a Markdown image without alt text', validTree({ 'paths/p/lessons/a/index.md': lessonMd('![](./i.svg)'), 'paths/p/lessons/a/i.svg': svg }), 'Image ./i.svg needs alt text'],
    ['an image that does not exist', validTree({ 'paths/p/lessons/a/index.md': lessonMd('![A pin](./gone.png)') }), 'Image ./gone.png does not exist'],
    [
      'a source image over 10 MB',
      validTree({ 'paths/p/lessons/a/index.md': lessonMd('![Big](./big.png)'), 'paths/p/lessons/a/big.png': Buffer.alloc(10 * 1024 * 1024 + 1) }),
      'Image ./big.png is larger than 10 MB',
    ],
    ['unreferenced media', validTree({ 'paths/p/lessons/a/stray.svg': svg }), 'paths/p/lessons/a/stray.svg: media file is not referenced'],
    [
      'a Checkpoint answer that is not one of its options',
      validTree({ 'paths/p/lessons/a/checkpoint.yaml': checkpointYaml.replace('answer: gnd', 'answer: vcc') }),
      'question "ground": answer "vcc" is not one of its options',
    ],
    [
      'a duplicate question id',
      validTree({ 'paths/p/lessons/a/checkpoint.yaml': checkpointYaml.replace('id: ground', 'id: baud') }),
      'question id "baud" is used twice',
    ],
    [
      'a Checkpoint question without an explanation',
      validTree({ 'paths/p/lessons/a/checkpoint.yaml': 'questions:\n  - id: q\n    kind: short\n    prompt: P?\n    accepted: [x]\n' }),
      'paths/p/lessons/a/checkpoint.yaml: questions.0.explanation',
    ],
    ['a Lab on an unknown Board', validTree(labFiles('x', { board: 'esp32' })), 'board "esp32" is not a known Board'],
    ['a Lab with a plain Flag encoding', validTree(labFiles('x', { encoding: 'plain' })), 'flag.encoding: must be a known encoding'],
    ['a Lab whose firmware is missing', validTree(labFiles('x', { firmware: 'firmware/missing.hex' })), 'firmware firmware/missing.hex does not exist'],
    ['a Lab firmware path outside the Lab folder', validTree(labFiles('x', { firmware: '../other/image.hex' })), 'does not exist in the Lab folder'],
    [
      'a Step without a Check',
      validTree({ ...labFiles('x'), 'labs/x/checks.ts': "export default { 'first-step': () => true };\n" }),
      'Step "second-step" has no Check',
    ],
    [
      'a Check without a Step',
      validTree({ ...labFiles('x'), 'labs/x/checks.ts': "export default { 'first-step': () => true, 'second-step': () => true, 'ghost': () => true };\n" }),
      'Check "ghost" has no Step',
    ],
    ['Checks that do not compile', validTree({ ...labFiles('x'), 'labs/x/checks.ts': 'export default {\n' }), 'checks.ts does not compile'],
    ['firmware without the Flag placeholder', validTree(labFiles('x', { image: Buffer.from([1, 2, 3]) })), 'Flag placeholder of length 30 exactly once (found 0)'],
    ['firmware with the placeholder twice', validTree(labFiles('x', { image: imageWithPlaceholder(2) })), '(found 2)'],
    ['a Flag length that does not match the word', validTree(labFiles('x', { length: 31 })), 'flag.length is 31, but a Flag with the word "blink" is 30 characters'],
    [
      'a real-looking Flag in a Lab file',
      validTree({ ...labFiles('x'), 'labs/x/steps/01-first-step.md': '---\ntitle: First step\n---\nTry hwdojo{blink_0123456789abcdef}\n' }),
      'labs/x/steps/01-first-step.md: contains something that looks like a real Flag',
    ],
    ['a badly named Step file', validTree({ ...labFiles('x'), 'labs/x/steps/third.md': '---\ntitle: T\n---\nB\n' }), 'Step files are named NN-<slug>.md'],
    ['an unknown directive', validTree({ 'paths/p/lessons/a/index.md': lessonMd(':::tip\nHi\n:::') }), 'Unknown block directive ":::tip"'],
  ];

  for (const [name, files, expected] of cases) {
    it(name, async () => {
      expect((await errorsOf(files)).join('\n')).toContain(expected);
    });
  }

  it('a link to a Draft shows as plain text, with a warning, until it is published', async () => {
    const files = validTree({
      'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'd') }),
      'paths/p/lessons/d/index.md': lessonMd('D', { status: 'draft' }),
      'paths/p/lessons/a/index.md': lessonMd('See [the next one](lesson:p/d).'),
    });
    for (const set of ['test', 'production'] as const) {
      const { content, warnings } = await build(tree(files), set);
      const html = content.lessons.find((l) => l.slug === 'a')?.html ?? '';
      expect(html).toContain('<span>the next one</span>');
      expect(html).not.toContain('lesson:p/d');
      expect(warnings.map((w) => w.message)).toEqual(expect.arrayContaining([expect.stringContaining('Lesson "p/d" is a Draft: it shows as plain text')]));
    }
  });

  it('a Published Path leaves its Draft Labs out until they are published', async () => {
    const files = validTree({ ...labFiles('wip', { status: 'draft' }), 'paths/p/path.md': pathMd({ modules: `${oneModule('a', 'b')}\n      - lab: wip` }) });
    for (const set of ['test', 'production'] as const) {
      const { content, warnings } = await build(tree(files), set);
      expect(content.paths[0]?.modules[0]?.items.map((i) => i.slug)).toEqual(['a', 'b']);
      expect(warnings.map((w) => w.message)).toEqual(expect.arrayContaining(['Lab "wip" is a Draft, so it is left out of its Module until it’s published']));
    }
  });

  it('a Draft Path is fine in production, even when the catalogue lists it', async () => {
    const files = validTree({
      'catalogue.yaml': 'CHH:\n  - p\n  - wip\n',
      'paths/wip/path.md': pathMd({ status: 'draft', modules: oneModule('x') }),
      'paths/wip/lessons/x/index.md': lessonMd('X', { status: 'draft' }),
    });
    expect(await errorsOf(files, 'production')).toEqual([]);
  });

  it('the media output stays empty when nothing is referenced', async () => {
    const root = tree(validTree());
    await build(root);
    expect(existsSync(join(root, '.out-media'))).toBe(false);
  });
});
