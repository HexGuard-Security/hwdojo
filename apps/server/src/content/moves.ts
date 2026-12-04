import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { contentItems, contentMoves, publishedUrls } from '../schema.ts';

/**
 * What a content Release does in the database once it is live (spec #139, ticket #158):
 * - every content address now live is remembered, so none can later disappear without a redirect;
 * - slug changes it carried move Learners' Progress and Checkpoint answers to the new address.
 *   They move now, not when the slug was changed, because until this moment the live site (and
 *   anything a Learner did on it) still used the old address.
 */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const urlOf = (i: { kind: string; slug: string; pathSlug: string }) => (i.kind === 'path' ? `/paths/${i.slug}` : i.kind === 'article' ? `/articles/${i.slug}` : i.kind === 'term' ? `/glossary/${i.slug}` : i.kind === 'lab' ? `/labs/${i.slug}` : `/paths/${i.pathSlug}/${i.slug}`);

export async function onContentLive(tx: Tx, now: Date) {
  // Fixtures are never in production, so their addresses are never owed.
  const live = await tx
    .select({ kind: contentItems.kind, slug: contentItems.slug, pathSlug: contentItems.pathSlug })
    .from(contentItems)
    .where(and(eq(contentItems.fixture, false), isNotNull(contentItems.publishedRevisionId), inArray(contentItems.state, ['published', 'retired'])));
  // Settings (#164) are items without an address.
  const pages = live.filter((i) => i.kind !== 'setting');
  if (pages.length) await tx.insert(publishedUrls).values(pages.map((i) => ({ url: urlOf(i), firstLiveAt: now }))).onConflictDoNothing();

  const moves = await tx.select().from(contentMoves).where(isNull(contentMoves.appliedAt)).orderBy(contentMoves.id);
  for (const m of moves) {
    if (m.kind === 'lesson') await moveLesson(tx, m.fromPath, m.fromSlug, m.toPath, m.toSlug);
    else if (m.kind === 'path') await movePath(tx, m.fromSlug, m.toSlug);
    // Articles and Glossary terms have no Progress to move.
    await tx.update(contentMoves).set({ appliedAt: now }).where(eq(contentMoves.id, m.id));
  }
}

/** Merging keeps the furthest Progress: complete wins, with the earliest completion. */
const PROGRESS_MERGE = sql`
  on conflict (user_id, kind, path, item) do update set
    state = case when item_progress.state = 'complete' or excluded.state = 'complete' then 'complete' else 'in_progress' end,
    completed_at = case
      when item_progress.completed_at is null then excluded.completed_at
      when excluded.completed_at is null then item_progress.completed_at
      else least(item_progress.completed_at, excluded.completed_at) end,
    updated_at = greatest(item_progress.updated_at, excluded.updated_at)`;
/** …and the latest answer to each question. */
const ANSWER_MERGE = sql`
  on conflict (user_id, path, lesson, question_id) do update set
    answer = excluded.answer, correct = excluded.correct, answered_at = excluded.answered_at
  where excluded.answered_at > checkpoint_answers.answered_at`;

async function moveLesson(tx: Tx, fromPath: string, fromSlug: string, toPath: string, toSlug: string) {
  await tx.execute(sql`
    insert into item_progress (user_id, kind, path, item, state, completed_at, updated_at)
    select user_id, kind, ${toPath}, ${toSlug}, state, completed_at, updated_at from item_progress
    where kind = 'lesson' and path = ${fromPath} and item = ${fromSlug}
    ${PROGRESS_MERGE}`);
  await tx.execute(sql`delete from item_progress where kind = 'lesson' and path = ${fromPath} and item = ${fromSlug}`);
  await tx.execute(sql`
    insert into checkpoint_answers (user_id, path, lesson, question_id, answer, correct, answered_at)
    select user_id, ${toPath}, ${toSlug}, question_id, answer, correct, answered_at from checkpoint_answers
    where path = ${fromPath} and lesson = ${fromSlug}
    ${ANSWER_MERGE}`);
  await tx.execute(sql`delete from checkpoint_answers where path = ${fromPath} and lesson = ${fromSlug}`);
}

async function movePath(tx: Tx, from: string, to: string) {
  await tx.execute(sql`
    insert into item_progress (user_id, kind, path, item, state, completed_at, updated_at)
    select user_id, kind, ${to}, item, state, completed_at, updated_at from item_progress
    where kind = 'lesson' and path = ${from}
    ${PROGRESS_MERGE}`);
  await tx.execute(sql`delete from item_progress where kind = 'lesson' and path = ${from}`);
  await tx.execute(sql`
    insert into checkpoint_answers (user_id, path, lesson, question_id, answer, correct, answered_at)
    select user_id, ${to}, lesson, question_id, answer, correct, answered_at from checkpoint_answers
    where path = ${from}
    ${ANSWER_MERGE}`);
  await tx.execute(sql`delete from checkpoint_answers where path = ${from}`);
}
