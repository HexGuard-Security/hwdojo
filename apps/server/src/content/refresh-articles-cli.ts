/**
 * One-time copy edit of the original Articles. Unlike import-cli (which leaves existing items
 * alone), this deliberately requests one reversible content Release through the editor's services.
 * Run in the new checkout with the site's DATABASE_URL and MEDIA_DIR. The default (--dry-run)
 * is a read-only comparison. Only --apply saves, checks and queues the changes.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { splitFrontmatter, type ServerManifest } from '@hwdojo/content';
import { systemClock, type Clock } from '@hwdojo/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { AGENT_ID, AgentTokens } from '../authoring/tokens.ts';
import { createDatabase, type Db } from '../db.ts';
import { contentItems, contentLocks, contentRevisions, releases } from '../schema.ts';
import { ContentAdmin } from './admin.ts';
import { saveBody } from './inputs.ts';
import { ContentLocks, LAPSE_MS } from './locks.ts';
import { sha256Of } from './media.ts';
import { Releases } from './releases.ts';

// Git 16d0c3b, as imported by store.ts. The original draft status lives on the item, not in fields.
const originals: Record<string, string> = {
  'choosing-a-logic-analyzer': '37f188fe32edee125f1635008b78c00ebcb47412d3f24b7126cb94943960566e',
  'finding-a-firmware-load-address': '8da3fb12a36e57d96420bc6e2779e9578ff6117664cfe9be4366198944783efb',
  'first-hour-with-a-board': 'f560342a43787ee25422d0314419a5fd9a578a379f30dd0b68ba689f6decc9cd',
  'first-week-checklist': '2479eb49af1048fa3aa5bad9184d30a59f2693f45f83350673e41d14e15f449f',
  'in-circuit-or-chip-off': 'e1764b8e00824e3b5ec03b751bc1eafaa323b524ef736ecbaf934acb5c1b1d49',
  'is-secure-boot-on': '66eb0eec9672dd83f06f86b8f63629d68d15c4e2782ce3d635073a7309dd8a45',
  'reading-a-boot-log': 'e2efa1ada3741b31237580499fa54147d58b9f6ca63dfb7bbd75a8e61e2708fb',
  'reading-binwalk-output': '630c0ba1318be6162d93b8651a1965a859435b662103c1d5e3ed45da01a70276',
  'reading-usb-descriptors': 'e18b91d812343044e4b1171cb7dbb36a7d37d72dcee5d18ed2718ad72baf08bf',
  'watching-a-device-phone-home': '6f138a39e9823e8e68ee8b2bde7e8176be8b43d6885b73e33e64ad4d8022562f',
  'writing-a-finding': '56a818dff206a50a2396ef9606d7683dd8dd1c4d16be21960e54d531bd293cd6',
};

export function fingerprint(fields: object, body: string, media: Record<string, string>): string {
  const entries = Object.entries(fields).sort(([a], [b]) => (a < b ? -1 : 1));
  return sha256Of(Buffer.from(JSON.stringify([entries, body, media])));
}

export async function refreshArticles(db: Db, clock: Clock, contentDir: string, manifest: ServerManifest, apply: boolean, baseline = originals) {
  const dir = join(contentDir, 'articles');
  const slugs = Object.keys(baseline).sort();
  const folders = readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  if (!isDeepStrictEqual(slugs, folders)) throw new Error('Expected the original article folders only');
  const files = slugs.map((slug) => {
    const doc = splitFrontmatter(readFileSync(join(dir, slug, 'index.md'), 'utf8'));
    if (!doc?.body.trim()) throw new Error(`${slug}: missing frontmatter or body`);
    const { status, ...fields } = doc.data as Record<string, unknown>;
    const { title, summary } = fields;
    if (status !== 'draft' || typeof title !== 'string' || typeof summary !== 'string' || !summary.trim()) throw new Error(`${slug}: expected original draft status, title and summary`);
    const patch = saveBody.parse({ fields: { title, summary }, body: doc.body });
    return { slug, fields, patch, media: { 'cover.svg': sha256Of(readFileSync(join(dir, slug, 'cover.svg'))) } };
  });

  return db.transaction(async (tx) => {
    if (apply) {
      await tx.execute(sql`set local lock_timeout = '5s'`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
    }
    const changes = [];
    for (const { slug, fields, patch, media } of files) {
      const query = tx.select().from(contentItems).where(and(eq(contentItems.kind, 'article'), eq(contentItems.pathSlug, ''), eq(contentItems.slug, slug)));
      const [item] = await (apply ? query.for('update') : query);
      if (!item || item.fixture || item.state !== 'published' || !item.publishedRevisionId) throw new Error(`${slug}: expected a published article`);
      if (item.workingRevisionId || item.publishError) throw new Error(`${slug}: has unpublished changes or a failed release`);
      const [rev] = await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId));
      if (!rev || rev.itemId !== item.id || rev.status !== 'published' || !rev.publishedAt || rev.checkpoint !== null) throw new Error(`${slug}: invalid published revision`);
      const current = rev.fields as Record<string, unknown>;
      if (!isDeepStrictEqual({ ...current, ...patch.fields }, fields) || !isDeepStrictEqual(rev.media, media)) throw new Error(`${slug}: metadata or media differ`);
      if (rev.body === patch.body && isDeepStrictEqual(current, fields)) continue;
      if (fingerprint(current, rev.body, rev.media) !== baseline[slug]) throw new Error(`${slug}: published revision differs from the original`);
      const [lock] = await tx.select().from(contentLocks).where(eq(contentLocks.itemId, item.id));
      if (lock && clock.now().getTime() - lock.seenAt.getTime() <= LAPSE_MS) throw new Error(`${slug}: being edited`);
      changes.push({ id: item.id, slug, patch });
    }
    const changed = changes.map((c) => c.slug);
    if (changes.length) {
      const [busy] = await tx.select({ id: releases.id }).from(releases).where(inArray(releases.status, ['pending', 'building', 'rollback-requested'])).limit(1);
      if (busy) throw new Error(`Release ${busy.id} is in progress`);
    }
    if (!apply || !changes.length) return { changed, releaseId: null, warnings: [] };

    // Drizzle nests these services' transactions as savepoints. Any failure aborts the whole batch.
    const scoped = tx as unknown as Db;
    await new AgentTokens(scoped, clock).ensureAgent();
    const locks = new ContentLocks(scoped, clock);
    const editor = new ContentAdmin(scoped, clock, contentDir, manifest);
    for (const { id, slug, patch } of changes) {
      if (!(await locks.acquire(id, AGENT_ID, { active: true })).held) throw new Error(`${slug}: being edited`);
      const result = await editor.save(id, patch, AGENT_ID);
      if (typeof result === 'string') throw new Error(`${slug}: ${result}`);
      await locks.release(id, AGENT_ID);
    }
    const ids = changes.map((c) => c.id);
    const { errors, warnings } = await editor.check(ids);
    if (errors.length) throw new Error(errors.join('\n'));
    const result = await new Releases(scoped, clock).publishMany(ids, AGENT_ID, 'Revise the original article collection for clarity and accuracy');
    if (typeof result === 'string') throw new Error(result);
    return { changed, releaseId: result.releaseId, warnings };
  }, apply ? {} : { accessMode: 'read only', isolationLevel: 'repeatable read' });
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { 'dry-run': { type: 'boolean' }, apply: { type: 'boolean', default: false } } });
  if (values.apply && values['dry-run']) throw new Error('Choose either --dry-run or --apply');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const root = resolve(import.meta.dirname, '../../../..');
  const manifest = JSON.parse(readFileSync(join(root, 'build/server-manifest.json'), 'utf8')) as ServerManifest;
  const database = createDatabase(process.env.DATABASE_URL);
  try {
    const result = await refreshArticles(database.db, systemClock, join(root, 'content'), manifest, values.apply);
    console.log(JSON.stringify({ dryRun: !values.apply, ...result }));
  } finally {
    await database.close();
  }
}
