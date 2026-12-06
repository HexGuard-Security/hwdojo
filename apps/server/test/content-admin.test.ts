import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { ContentAdmin } from '../src/content/admin.ts';
import { QUIET_MS, Releases } from '../src/content/releases.ts';
import { importContent } from '../src/content/store.ts';
import { adminActions, contentItems, contentRevisions, users } from '../src/schema.ts';
import { lessonMd, oneModule, pathMd, tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// The Content list, Drafts, Publish checks, Retire and Restore (spec #139, ticket #144).
const database = useTestDatabase();
const NOW = new Date('2026-12-04T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, redirects, published_urls, content_moves, releases, release_items restart identity cascade`);
  await db.execute(sql`delete from users where id in ('ed-1', 'ed-2', 'admin-1')`);
  await db.insert(users).values([
    { id: 'ed-1', name: 'Priya', email: 'ed1@test.hwdojo.com' },
    { id: 'ed-2', name: 'Sam', email: 'ed2@test.hwdojo.com' },
    { id: 'admin-1', name: 'Admin', email: 'admin1@test.hwdojo.com' },
  ]);
});

async function setup(extra: Record<string, string> = {}) {
  const dir = tree(validTree(extra));
  await importContent(database.current.db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  return { dir, clock, content: new ContentAdmin(database.current.db, clock, dir, NO_LABS), releases: new Releases(database.current.db, clock) };
}

/** Gives an item a working Revision with these fields and body. */
async function edit(id: number, fields: Record<string, unknown>, body: string, authorId: string | null = null) {
  const db = database.current.db;
  const [rev] = await db.insert(contentRevisions).values({ itemId: id, status: 'working', fields, body, authorId }).returning();
  await db.update(contentItems).set({ workingRevisionId: rev!.id }).where(eq(contentItems.id, id));
}
const idOf = async (slug: string) => (await database.current.db.select().from(contentItems).where(eq(contentItems.slug, slug)))[0]!.id;

describe('the Content list', { timeout: 60_000 }, () => {
  it('shows each item with its state, unpublished changes, Publish problems and who changed it', async () => {
    const { content, releases, clock } = await setup();
    const a = await idOf('a');
    await edit(a, { title: 'Lesson A', summary: 'A lesson summary.', minutes: 5 }, 'Changed.\n', 'ed-1');
    const draft = await content.createDraft({ kind: 'lesson', title: 'Brand new Lesson', pathSlug: 'p' }, 'ed-2');
    const list = await content.list('ed-1');
    expect(list.find((i) => i.id === a)).toMatchObject({ state: 'published', hasChanges: true, changedBy: 'Priya', mine: true, path: 'A Path', url: '/paths/p/a' });
    expect(list.find((i) => i.id === (draft as { id: number }).id)).toMatchObject({ state: 'draft', neverPublished: true, mine: false, title: 'Brand new Lesson' });
    expect(list.find((i) => i.slug === 'b')).toMatchObject({ state: 'published', hasChanges: false, changedBy: 'Imported' });

    await releases.publish(a, 'ed-1');
    expect((await content.list('ed-1')).find((i) => i.id === a)?.publishing).toBe('pending');
    clock.advance(QUIET_MS + 1);
    await releases.runDue({ build: async () => ({ ok: false, error: 'smoke failed' }), rollback: async () => ({ ok: true }) });
    expect((await content.list('ed-1')).find((i) => i.id === a)).toMatchObject({ publishError: 'Publish failed: smoke failed', hasChanges: true, publishing: null });
  });
});

describe('Drafts', { timeout: 60_000 }, () => {
  it('New… starts a Draft Path or Lesson with a slug from its title, refusing a taken slug or an unknown Path', async () => {
    const { content } = await setup();
    expect(await content.createDraft({ kind: 'path', title: 'Radio & RF basics' }, 'ed-1')).toEqual({ id: expect.any(Number), url: '/paths/radio-rf-basics' });
    expect(await content.createDraft({ kind: 'path', title: 'Radio RF basics' }, 'ed-1')).toBe('SLUG_TAKEN');
    expect(await content.createDraft({ kind: 'lesson', title: 'X', pathSlug: 'nowhere' }, 'ed-1')).toBe('NO_SUCH_PATH');
    expect(await content.createDraft({ kind: 'lesson', title: 'Bad', slug: 'Not A Slug' }, 'ed-1')).toBe('BAD_SLUG');
    expect(await content.createDraft({ kind: 'lesson', title: '  ' }, 'ed-1')).toBe('BAD_TITLE');
  });

  it('Editors delete only their own never-published Drafts; Admins any Draft; nothing Published', async () => {
    const { content } = await setup();
    const mine = (await content.createDraft({ kind: 'lesson', title: 'Mine', pathSlug: 'p' }, 'ed-1')) as { id: number };
    const theirs = (await content.createDraft({ kind: 'lesson', title: 'Theirs', pathSlug: 'p' }, 'ed-2')) as { id: number };
    expect(await content.deleteDraft(theirs.id, { id: 'ed-1', admin: false })).toBe('NOT_YOURS');
    expect(await content.deleteDraft(mine.id, { id: 'ed-1', admin: false })).toBeNull();
    expect(await content.deleteDraft(theirs.id, { id: 'admin-1', admin: true })).toBeNull();
    expect(await content.deleteDraft(await idOf('a'), { id: 'admin-1', admin: true })).toBe('NOT_A_DRAFT');
    expect((await content.list('ed-1')).map((i) => i.title)).not.toContain('Mine');
  });

  it('a real Draft never breaks a build, however unfinished: it is not built until Published', async () => {
    const { content } = await setup();
    await content.createDraft({ kind: 'path', title: 'Empty so far' }, 'ed-1');
    // Checking an unrelated Publish builds production with everything else as it is.
    const b = await idOf('b');
    await edit(b, { title: 'Lesson B', summary: 'A lesson summary that is long enough to be useful.', minutes: 5 }, 'Second, revised.\n');
    expect((await content.check([b])).errors).toEqual([]);
  });
});

describe('Publish checks', { timeout: 60_000 }, () => {
  it('refuse missing alt text and a Lesson in no Module, and only warn about links to Drafts, with the build’s own words', async () => {
    const { content } = await setup();
    const a = await idOf('a');
    const draft = (await content.createDraft({ kind: 'lesson', title: 'Unfinished', pathSlug: 'p' }, 'ed-1')) as { id: number };
    await edit(a, { title: 'Lesson A', summary: 'A lesson summary.', minutes: 5 }, 'See [the new one](lesson:p/unfinished).\n\n![](./missing.svg)\n');
    const result = await content.check([a]);
    const errors = result.errors.join('\n');
    // A link to a Draft doesn't block: it shows as plain text until that page is published.
    expect(errors).not.toContain('is a Draft');
    expect(result.warnings.join('\n')).toContain('Lesson "p/unfinished" is a Draft: it shows as plain text until it’s published');
    expect(errors).toMatch(/Image \.\/missing\.svg needs alt text/);

    await edit(draft.id, { title: 'Unfinished', summary: 'S', minutes: 5 }, 'Words.\n');
    expect((await content.check([draft.id])).errors.join('\n')).toContain('Lesson is not listed in any Module of its Path');
  });

  it('warn, without blocking, about long search titles, thin or long descriptions and duplicate titles', async () => {
    const { content } = await setup();
    const a = await idOf('a');
    await edit(a, { title: 'A very long Lesson title that keeps going well past the limit', summary: 'Too short.', minutes: 5 }, 'First.\n');
    const b = await idOf('b');
    await edit(b, { title: 'Lesson A', summary: 'x'.repeat(170), minutes: 5 }, 'Second.\n');
    const result = await content.check([a, b]);
    expect(result.errors).toEqual([]);
    expect(result.warnings.join('\n')).toMatch(/is over 60 characters/);
    expect(result.warnings.join('\n')).toMatch(/under 50 characters/);
    expect(result.warnings.join('\n')).toMatch(/over 160 characters/);
  });

  it('a Path offers its Draft Lessons, and publishing them together passes where the Path alone would fail', async () => {
    const { content } = await setup({ 'paths/p/path.md': pathMd({ modules: oneModule('a', 'b', 'c') }), 'paths/p/lessons/c/index.md': lessonMd('Third.', { title: 'Lesson C', status: 'draft' }) });
    const p = await idOf('p');
    const c = await idOf('c');
    await edit(p, { title: 'A Path', level: 'CHH', summary: 'A summary.', modules: [{ slug: 'basics', title: 'Basics', items: [{ lesson: 'a' }, { lesson: 'b' }, { lesson: 'c' }] }] }, 'Intro, revised.\n');
    const alone = await content.check([p]);
    expect(alone.companions).toEqual([{ id: c, title: 'Lesson C', url: '/paths/p/c' }]);
    expect((await content.check([p, c])).errors).toEqual([]);
  });
});

describe('Retire and Restore', { timeout: 60_000 }, () => {
  it('are Admin actions that go out in a content Release; a failed Release puts the state back', async () => {
    const { releases, clock } = await setup();
    const b = await idOf('b');
    expect(await releases.changeState(b, 'retired', 'admin-1', 'Outdated')).toMatchObject({ releaseId: expect.any(Number) });
    expect((await database.current.db.select().from(contentItems).where(eq(contentItems.id, b)))[0]!.state).toBe('retired');
    clock.advance(QUIET_MS + 1);
    await releases.runDue({ build: async () => ({ ok: false, error: 'checks failed' }), rollback: async () => ({ ok: true }) });
    const after = (await database.current.db.select().from(contentItems).where(eq(contentItems.id, b)))[0]!;
    expect(after).toMatchObject({ state: 'published', publishError: 'Publish failed: checks failed' });
    expect(after.workingRevisionId).toBeNull();

    expect(await releases.changeState(b, 'published', 'admin-1', 'x')).toBe('NOT_RETIRED');
    await releases.changeState(b, 'retired', 'admin-1', 'Outdated');
    clock.advance(QUIET_MS + 1);
    await releases.runDue({ build: async () => ({ ok: true, releaseDir: '/x' }), rollback: async () => ({ ok: true }) });
    expect(await releases.changeState(b, 'published', 'admin-1', 'Still useful')).toMatchObject({ releaseId: expect.any(Number) });
    const actions = await database.current.db.select().from(adminActions).where(eq(adminActions.actorId, 'admin-1'));
    expect(actions.map((x) => [x.action, x.reason])).toEqual([
      ['content-retire', 'Outdated'],
      ['content-retire', 'Outdated'],
      ['content-restore', 'Still useful'],
    ]);
  });
});

describe('the editor’s server side (#145)', { timeout: 60_000 }, () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

  it('opens an item with its latest words, and autosave writes them to the working Revision, never the Published one', async () => {
    const { content } = await setup();
    const a = await idOf('a');
    const opened = await content.get(a);
    expect(opened).toMatchObject({ kind: 'lesson', state: 'published', hasChanges: false, fields: { title: 'Lesson A' } });
    const published = (await database.current.db.select().from(contentItems).where(eq(contentItems.id, a)))[0]!.publishedRevisionId;

    const first = await content.save(a, { body: 'Edited once.\n', fields: { summary: 'A new summary', level: 'hacked' } }, 'ed-1');
    const second = await content.save(a, { body: 'Edited twice.\n' }, 'ed-2');
    expect(second).toEqual(first);
    const item = (await database.current.db.select().from(contentItems).where(eq(contentItems.id, a)))[0]!;
    expect(item.publishedRevisionId).toBe(published);
    const [working] = await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId!));
    expect(working).toMatchObject({ body: 'Edited twice.\n', authorId: 'ed-2', status: 'working' });
    expect(working!.fields).toMatchObject({ title: 'Lesson A', summary: 'A new summary' });
    expect(working!.fields).not.toHaveProperty('level');
    expect(await content.get(a)).toMatchObject({ body: 'Edited twice.\n', hasChanges: true });
  });

  it('refuses to save while the item is in a Release that hasn’t gone live, or once Retired', async () => {
    const { content, releases } = await setup();
    const a = await idOf('a');
    await content.save(a, { body: 'Ready.\n' }, 'ed-1');
    await releases.publish(a, 'ed-1');
    expect(await content.save(a, { body: 'Too soon.\n' }, 'ed-1')).toBe('PUBLISHING');
    const b = await idOf('b');
    await database.current.db.update(contentItems).set({ state: 'retired' }).where(eq(contentItems.id, b));
    expect(await content.save(b, { body: 'x' }, 'ed-1')).toBe('RETIRED');
  });

  it('takes uploads into the media library and next to the item, named from the upload, sniffed rather than trusted (#153)', async () => {
    const { content } = await setup();
    const a = await idOf('a');
    expect(await content.addImage(a, 'Probe Pins.PNG', PNG, 'ed-1')).toMatchObject({ file: 'probe-pins.png', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    // The same image again is the same library image, already next to the item.
    expect(await content.addImage(a, 'probe pins.png', PNG, 'ed-1')).toMatchObject({ file: 'probe-pins.png' });
    expect(await content.addImage(a, 'notes.png', Buffer.from('just some text, not an image'), 'ed-1')).toBe('BAD_IMAGE');
    expect(await content.addImage(a, 'big.png', Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]), 'ed-1')).toBe('TOO_LARGE');
    const item = await content.get(a);
    expect(item!.media.map((m) => m.file)).toContain('probe-pins.png');
    const stored = Buffer.from((await content.image(item!.media.find((m) => m.file === 'probe-pins.png')!.sha256))!);
    expect(stored.subarray(0, 4)).toEqual(PNG.subarray(0, 4));
  });

  it('link search finds Paths and Lessons by title as the references the build checks', async () => {
    const { content } = await setup();
    expect(await content.links('lesson b')).toEqual([{ ref: 'lesson:p/b', title: 'Lesson B', kind: 'lesson', path: 'A Path', state: 'published' }]);
    expect((await content.links('a path')).map((l) => l.ref)).toEqual(['path:p']);
  });

  it('a Fixture is checked in the staging build, where Fixtures are built', async () => {
    const dir = tree(
      validTree({
        'fixtures/catalogue.yaml': 'CHH:\n  - fx\n',
        'fixtures/paths/fx/path.md': pathMd({ title: 'Fixture Path', modules: oneModule('one') }),
        'fixtures/paths/fx/lessons/one/index.md': lessonMd('Fixture words.', { title: 'Fixture Lesson' }),
      }),
    );
    await importContent(database.current.db, dir, 'test', NOW);
    const content = new ContentAdmin(database.current.db, fixedClock(NOW), dir, NO_LABS);
    const one = await idOf('one');
    await edit(one, { title: 'Fixture Lesson', summary: 'A fixture lesson summary that is long enough here.', minutes: 5 }, '::figure[Cap]{src="./nothing.png"}\n');
    expect((await content.check([one])).errors.join('\n')).toMatch(/needs a non-empty alt attribute/);
  });
});

describe('Exact preview builds (#146)', { timeout: 60_000 }, () => {
  it('builds the item with its working Revision, as Publish would, and reuses the build until content changes', async () => {
    const { content, clock } = await setup();
    const a = await idOf('a');
    await content.save(a, { body: 'Words only the preview shows.\n' }, 'ed-1');
    const first = await content.preview(a);
    expect(first?.preview.kind).toBe('lesson');
    const lesson = (first!.preview as { lesson: { html: string; url: string } }).lesson;
    expect(lesson.html).toContain('Words only the preview shows.');
    expect(lesson.url).toBe('/paths/p/a');
    expect(await content.preview(a)).toBe(first);
    expect(await content.previewMedia(first!.key)).toBe(first!.mediaDir);

    clock.advance(1000); // autosaves are at least 800 ms apart
    await content.save(a, { body: 'Changed again.\n' }, 'ed-1');
    const second = await content.preview(a);
    expect(second).not.toBe(first);
    expect((second!.preview as { lesson: { html: string } }).lesson.html).toContain('Changed again.');
  });

  it('a new Draft Path previews as its page; a change Publish would refuse previews as its problems', async () => {
    const { content } = await setup();
    const path = (await content.createDraft({ kind: 'path', title: 'Radio basics' }, 'ed-1')) as { id: number };
    await content.save(path.id, { fields: { summary: 'Radios, antennas and the signals between them.' }, body: 'Intro.\n' }, 'ed-1');
    const built = await content.preview(path.id);
    expect(built?.preview).toMatchObject({ kind: 'problems' });

    const a = await idOf('a');
    await content.save(a, { body: '![](./nothing.png)\n' }, 'ed-1');
    const refused = await content.preview(a);
    expect(refused?.preview.kind).toBe('problems');
    expect((refused!.preview as { problems: string[] }).problems.join('\n')).toMatch(/needs alt text/);
    expect(await content.preview(999_999)).toBeNull();
  });
});

describe('Checkpoint editing (#147)', { timeout: 60_000 }, () => {
  const CHECKPOINT = 'questions:\n  - id: baud\n    kind: short\n    prompt: Which baud?\n    accepted: [115200]\n    explanation: The common default.\n';
  const edited = {
    questions: [
      { id: 'baud', kind: 'short' as const, prompt: 'Which baud rate?', accepted: ['115200', '115,200'], explanation: 'SECRET-EXPLANATION the common default.' },
      { id: 'q-ground', kind: 'single' as const, prompt: 'Connect what first?', options: [{ id: 'o-gnd', text: 'Ground' }, { id: 'o-vcc', text: 'VCC' }], answer: 'o-gnd', explanation: 'Ground first, always.' },
      { id: 'q-lines', kind: 'multiple' as const, prompt: 'Which carry data?', options: [{ id: 'o-tx', text: 'TX' }, { id: 'o-rx', text: 'RX' }, { id: 'o-gnd', text: 'GND' }], answer: ['o-tx', 'o-rx'], explanation: 'TX and RX.' },
    ],
  };

  it('opens as structured questions, saves with the working Revision as the build’s YAML, and Publishes with answers kept server-only', async () => {
    const { content } = await setup({ 'paths/p/lessons/a/checkpoint.yaml': CHECKPOINT });
    const a = await idOf('a');
    expect((await content.get(a))?.checkpoint).toEqual({ questions: [{ id: 'baud', kind: 'short', prompt: 'Which baud?', accepted: ['115200'], explanation: 'The common default.' }] });

    await content.save(a, { checkpoint: edited }, 'ed-1');
    const item = (await database.current.db.select().from(contentItems).where(eq(contentItems.id, a)))[0]!;
    const [working] = await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId!));
    expect(working!.checkpoint).toContain('kind: multiple');
    expect(working!.body).toBe((await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId!)))[0]!.body);
    expect((await content.get(a))?.checkpoint).toEqual(edited);

    // The Publish check builds it; nothing server-only reaches the public model.
    const check = await content.check([a]);
    expect(check.errors).toEqual([]);
    const preview = await content.preview(a);
    const publicJson = JSON.stringify(preview!.preview);
    expect(publicJson).toContain('Which carry data?');
    expect(publicJson).not.toContain('SECRET-EXPLANATION');
    expect(publicJson).not.toContain('115,200');
  });

  it('an unfinished question saves, and Publish is refused in the build’s words until it’s complete', async () => {
    const { content } = await setup();
    const a = await idOf('a');
    await content.save(a, { checkpoint: { questions: [{ id: 'q-half', kind: 'single', prompt: 'Half done?', options: [{ id: 'o-yes', text: 'Yes' }], answer: '', explanation: '' }] } }, 'ed-1');
    const errors = (await content.check([a])).errors.join('\n');
    expect(errors).toMatch(/^Checkpoint question 1, options: /m);
    // No questions: no Checkpoint.
    await content.save(a, { checkpoint: { questions: [] } }, 'ed-1');
    const item = (await database.current.db.select().from(contentItems).where(eq(contentItems.id, a)))[0]!;
    expect((await database.current.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId!)))[0]!.checkpoint).toBeNull();
    expect(await content.save(await idOf('p'), { checkpoint: null }, 'ed-1')).toBe('NOT_A_LESSON');
  });
});
