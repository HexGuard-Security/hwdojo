import { textBlocks } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { diffArrays, diffWords } from 'diff';
import { and, desc, eq, inArray, lt, notExists, or, sql } from 'drizzle-orm';
import { parse as parseYaml } from 'yaml';
import type { Db } from '../db.ts';
import { contentItems, contentRevisions, releaseItems, releases, users } from '../schema.ts';

/**
 * History, compare and restore (spec #139, ticket #149). Every Revision that was Published is
 * kept forever; unpublished changes replaced by a Restore are kept 90 days as "Discarded draft".
 * Restore never rewrites history: it copies an old version into a new working Revision, and
 * publishing that is an ordinary Publish.
 */

export const DISCARDED_KEEP_MS = 90 * 24 * 60 * 60 * 1000;

type Fields = Record<string, unknown>;
interface Version {
  fields: Fields;
  body: string;
  checkpoint: string | null;
}

export interface HistoryEntry {
  id: number;
  kind: 'live' | 'published' | 'discarded' | 'working';
  /** When it went live, was discarded, or (unpublished changes) last saved. */
  at: string;
  by: string;
  note: string | null;
  release: { id: number; status: string } | null;
  title: string;
}

/** One side of a changed block: runs of text, marked where they differ from the other side. */
export type Segment = { text: string; change?: 'removed' | 'added' };
export interface BlockRow {
  kind: string;
  change: 'same' | 'changed' | 'added' | 'removed';
  before: Segment[] | null;
  after: Segment[] | null;
}
export interface FieldChange {
  field: string;
  before: string;
  after: string;
}
export interface Comparison {
  fields: FieldChange[];
  blocks: BlockRow[];
}

const IMPORT_NOTES = /^(Imported from the content files|Synced from the fixture files)/;
/** Who made a version: their name; "Imported" for the one-time import; "Deleted Account" once the author's Account is gone. */
const byOf = (authorId: string | null, name: string | null, note: string | null) => (authorId ? name || 'Someone' : note && IMPORT_NOTES.test(note) ? 'Imported' : 'Deleted Account');

const show = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v));

/** What a reader would notice changed in a Checkpoint, question by question. */
function checkpointChanges(before: string | null, after: string | null): FieldChange[] {
  type Q = { id: string; kind: string; prompt?: string; options?: { id: string; text: string }[]; answer?: unknown; accepted?: unknown; explanation?: string };
  const read = (text: string | null): Q[] => {
    if (!text) return [];
    try {
      return ((parseYaml(text) as { questions?: Q[] } | null)?.questions ?? []).filter((q) => q && typeof q.id === 'string');
    } catch {
      return [];
    }
  };
  const a = read(before);
  const b = read(after);
  const out: FieldChange[] = [];
  if (!a.length && b.length) out.push({ field: 'Checkpoint', before: '', after: `Added, ${b.length} question${b.length === 1 ? '' : 's'}` });
  if (a.length && !b.length) return [{ field: 'Checkpoint', before: `${a.length} question${a.length === 1 ? '' : 's'}`, after: 'Removed' }];
  const old = new Map(a.map((q, i) => [q.id, { q, i }]));
  b.forEach((q, i) => {
    const was = old.get(q.id);
    const label = `Checkpoint question ${i + 1}`;
    if (!was) return out.push({ field: `${label} (new)`, before: '', after: q.prompt ?? '' });
    old.delete(q.id);
    for (const key of ['kind', 'prompt', 'options', 'answer', 'accepted', 'explanation'] as const) {
      const x = key === 'options' ? was.q.options?.map((o) => o.text) : was.q[key];
      const y = key === 'options' ? q.options?.map((o) => o.text) : q[key];
      if (show(x) !== show(y)) out.push({ field: `${label}, ${key === 'accepted' ? 'accepted answers' : key}`, before: show(x), after: show(y) });
    }
    if (was.i !== i && !out.some((c) => c.field.startsWith(label))) out.push({ field: `${label}`, before: `was question ${was.i + 1}`, after: 'moved' });
  });
  for (const { q, i } of old.values()) out.push({ field: `Checkpoint question ${i + 1} (removed)`, before: q.prompt ?? '', after: '' });
  return out;
}

const FIELD_NAMES: Record<string, string> = { title: 'Title', summary: 'Summary', minutes: 'Minutes to read', level: 'Level', icon: 'Icon', modules: 'Modules', searchTitle: 'Search title', searchDescription: 'Search description', hideFromSearch: 'Hidden from search engines' };

/** Field changes (title, summary, search fields, anything else in the frontmatter, the Checkpoint) and the rendered text, block by block. */
export function compareVersions(before: Version, after: Version): Comparison {
  const fields: FieldChange[] = [];
  const keys = [...new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])].filter((k) => k !== 'status');
  const order = Object.keys(FIELD_NAMES);
  keys.sort((x, y) => (order.indexOf(x) + 1 || 99) - (order.indexOf(y) + 1 || 99));
  for (const k of keys) {
    const x = show(before.fields[k]);
    const y = show(after.fields[k]);
    if (x !== y) fields.push({ field: FIELD_NAMES[k] ?? k, before: x, after: y });
  }
  fields.push(...checkpointChanges(before.checkpoint, after.checkpoint));

  const a = textBlocks(before.body);
  const b = textBlocks(after.body);
  const key = (x: { kind: string; text: string }) => `${x.kind}\u0000${x.text}`;
  const parts = diffArrays(a.map(key), b.map(key));
  const blocks: BlockRow[] = [];
  const split = (k: string) => ({ kind: k.slice(0, k.indexOf('\u0000')), text: k.slice(k.indexOf('\u0000') + 1) });
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (!part.added && !part.removed) {
      for (const k of part.value) {
        const x = split(k);
        blocks.push({ kind: x.kind, change: 'same', before: [{ text: x.text }], after: [{ text: x.text }] });
      }
      continue;
    }
    // A removal followed by an addition: pair them up as changed blocks, word by word.
    const removed = part.removed ? part.value.map(split) : [];
    const next = part.removed && parts[i + 1]?.added ? parts[++i]!.value.map(split) : [];
    const added = part.added ? part.value.map(split) : next;
    const paired = Math.min(removed.length, added.length);
    for (let j = 0; j < paired; j++) {
      const words = diffWords(removed[j]!.text, added[j]!.text);
      blocks.push({
        kind: added[j]!.kind,
        change: 'changed',
        before: words.filter((w) => !w.added).map((w) => (w.removed ? { text: w.value, change: 'removed' as const } : { text: w.value })),
        after: words.filter((w) => !w.removed).map((w) => (w.added ? { text: w.value, change: 'added' as const } : { text: w.value })),
      });
    }
    for (const x of removed.slice(paired)) blocks.push({ kind: x.kind, change: 'removed', before: [{ text: x.text, change: 'removed' }], after: null });
    for (const x of added.slice(paired)) blocks.push({ kind: x.kind, change: 'added', before: null, after: [{ text: x.text, change: 'added' }] });
  }
  return { fields, blocks };
}

export type RestoreError = 'NOT_FOUND' | 'NOT_A_VERSION' | 'PUBLISHING' | 'RETIRED';

export class ContentHistory {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** The item's versions, newest first: unpublished changes, the live version, earlier Published ones, discarded drafts. */
  async list(itemId: number): Promise<HistoryEntry[] | null> {
    const [item] = await this.db.select().from(contentItems).where(eq(contentItems.id, itemId));
    if (!item) return null;
    const rows = await this.db
      .select({ rev: contentRevisions, name: users.name })
      .from(contentRevisions)
      .leftJoin(users, eq(users.id, contentRevisions.authorId))
      .where(and(eq(contentRevisions.itemId, itemId), or(inArray(contentRevisions.status, ['published', 'discarded']), eq(contentRevisions.id, item.workingRevisionId ?? -1))));
    const carried = rows.length
      ? await this.db
          .select({ revisionId: releaseItems.toRevisionId, releaseId: releases.id, status: releases.status })
          .from(releaseItems)
          .innerJoin(releases, eq(releases.id, releaseItems.releaseId))
          .where(
            inArray(
              releaseItems.toRevisionId,
              rows.map((r) => r.rev.id),
            ),
          )
          .orderBy(desc(releases.id))
      : [];
    const releaseOf = new Map<number, { id: number; status: string }>();
    for (const c of carried) if (!releaseOf.has(c.revisionId)) releaseOf.set(c.revisionId, { id: c.releaseId, status: c.status });
    const entries = rows.map(({ rev, name }): HistoryEntry => {
      const kind = rev.id === item.workingRevisionId ? 'working' : rev.id === item.publishedRevisionId ? 'live' : rev.status === 'discarded' ? 'discarded' : 'published';
      const at = kind === 'discarded' ? rev.discardedAt : kind === 'working' ? rev.createdAt : (rev.publishedAt ?? rev.createdAt);
      return { id: rev.id, kind, at: (at ?? rev.createdAt).toISOString(), by: byOf(rev.authorId, name, rev.note), note: rev.note, release: releaseOf.get(rev.id) ?? null, title: String((rev.fields as Fields).title ?? item.slug) };
    });
    const rank = { working: 0, live: 1, published: 2, discarded: 2 } as const;
    return entries.sort((x, y) => rank[x.kind] - rank[y.kind] || y.at.localeCompare(x.at) || y.id - x.id);
  }

  /** Compares two of the item's versions (older first); either may be "live". */
  async compare(itemId: number, beforeId: number | 'live', afterId: number | 'live'): Promise<Comparison | null> {
    const [item] = await this.db.select().from(contentItems).where(eq(contentItems.id, itemId));
    if (!item) return null;
    const ids = [beforeId, afterId].map((x) => (x === 'live' ? item.publishedRevisionId : x));
    if (ids.some((x) => !x)) return null;
    const revs = await this.db
      .select()
      .from(contentRevisions)
      .where(and(eq(contentRevisions.itemId, itemId), inArray(contentRevisions.id, ids as number[])));
    const find = (id: number) => revs.find((r) => r.id === id);
    const a = find(ids[0]!);
    const b = find(ids[1]!);
    if (!a || !b) return null;
    return compareVersions({ fields: a.fields as Fields, body: a.body, checkpoint: a.checkpoint }, { fields: b.fields as Fields, body: b.body, checkpoint: b.checkpoint });
  }

  /**
   * Restore this version: a copy of it becomes the item's working Revision. Unpublished changes it
   * replaces become a "Discarded draft" (kept 90 days). History is never rewritten.
   */
  async restore(itemId: number, revisionId: number, actorId: string): Promise<{ revisionId: number; discarded: number | null } | RestoreError> {
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, itemId)).for('update');
      if (!item) return 'NOT_FOUND';
      if (item.state === 'retired') return 'RETIRED';
      const [busy] = await tx
        .select({ id: releases.id })
        .from(releaseItems)
        .innerJoin(releases, eq(releases.id, releaseItems.releaseId))
        .where(and(eq(releaseItems.itemId, itemId), inArray(releases.status, ['pending', 'building'])));
      if (busy) return 'PUBLISHING';
      const [source] = await tx
        .select()
        .from(contentRevisions)
        .where(and(eq(contentRevisions.id, revisionId), eq(contentRevisions.itemId, itemId), inArray(contentRevisions.status, ['published', 'discarded'])));
      if (!source || source.id === item.workingRevisionId) return 'NOT_A_VERSION';
      const now = this.clock.now();
      if (item.workingRevisionId) await tx.update(contentRevisions).set({ status: 'discarded', discardedAt: now }).where(eq(contentRevisions.id, item.workingRevisionId));
      const when = (source.publishedAt ?? source.createdAt).toISOString().slice(0, 10);
      const [copy] = await tx
        .insert(contentRevisions)
        .values({
          itemId,
          status: 'working',
          fields: source.fields,
          body: source.body,
          checkpoint: source.checkpoint,
          media: source.media,
          authorId: actorId,
          note: `Restored from the version of ${when}`,
          createdAt: now,
        })
        .returning({ id: contentRevisions.id });
      await tx.update(contentItems).set({ workingRevisionId: copy!.id, publishError: null, updatedAt: now }).where(eq(contentItems.id, itemId));
      return { revisionId: copy!.id, discarded: item.workingRevisionId };
    });
  }

  /** The 90-day cleanup: deletes discarded drafts older than that, unless a Release still refers to them. */
  async deleteOldDiscarded(): Promise<number> {
    const cutoff = new Date(this.clock.now().getTime() - DISCARDED_KEEP_MS);
    const gone = await this.db
      .delete(contentRevisions)
      .where(
        and(
          eq(contentRevisions.status, 'discarded'),
          lt(contentRevisions.discardedAt, cutoff),
          notExists(this.db.select({ one: sql`1` }).from(releaseItems).where(or(eq(releaseItems.toRevisionId, contentRevisions.id), eq(releaseItems.fromRevisionId, contentRevisions.id)))),
        ),
      )
      .returning({ id: contentRevisions.id });
    return gone.length;
  }
}
