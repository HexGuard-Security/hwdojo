import type { Clock } from '@hwdojo/shared';
import type { ServerManifest } from '@hwdojo/content';
import { and, desc, eq, or, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { checkpointAnswers, itemProgress } from '../schema.ts';
import { type Answer, fitsQuestion, type Grade, grade } from './grading.ts';

export type ProgressState = 'in_progress' | 'complete';

/**
 * Learning: Item Progress and Checkpoints for signed-in Learners. Progress only
 * ever moves forward: nothing here (or any content edit) un-completes an Item.
 */
export class Learning {
  private db: Db;
  private manifest: ServerManifest;
  private clock: Clock;

  constructor(db: Db, manifest: ServerManifest, clock: Clock) {
    this.db = db;
    this.manifest = manifest;
    this.clock = clock;
  }

  lesson(path: string, lesson: string) {
    return this.manifest.lessons.find((l) => l.path === path && l.lesson === lesson);
  }

  /** Records progress, never moving a complete Item back to in progress. */
  async record(userId: string, path: string, lesson: string, state: ProgressState): Promise<void> {
    const now = this.clock.now();
    await this.db
      .insert(itemProgress)
      .values({ userId, kind: 'lesson', path, item: lesson, state, completedAt: state === 'complete' ? now : null, updatedAt: now })
      .onConflictDoUpdate({
        target: [itemProgress.userId, itemProgress.kind, itemProgress.path, itemProgress.item],
        set: {
          state: sql`case when ${itemProgress.state} = 'complete' then 'complete' else excluded.state end`,
          completedAt: sql`coalesce(${itemProgress.completedAt}, excluded.completed_at)`,
          updatedAt: now,
        },
      });
  }

  /** This Path's Lessons, plus every Lab (a Lab can be in several Paths; its Progress is its own). */
  async progressForPath(userId: string, path: string) {
    const rows = await this.db
      .select({ kind: itemProgress.kind, item: itemProgress.item, state: itemProgress.state })
      .from(itemProgress)
      .where(
        and(
          eq(itemProgress.userId, userId),
          or(and(eq(itemProgress.kind, 'lesson'), eq(itemProgress.path, path)), and(eq(itemProgress.kind, 'lab'), eq(itemProgress.path, ''))),
        ),
      );
    return rows.map((r) => ({
      kind: r.kind === 'lab' ? ('lab' as const) : ('lesson' as const),
      slug: r.item,
      state: r.state === 'complete' ? ('complete' as const) : ('in-progress' as const),
    }));
  }

  /** The Path whose Lessons this Learner touched most recently, or null when they haven't started any. */
  async recentPath(userId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ path: itemProgress.path })
      .from(itemProgress)
      .where(and(eq(itemProgress.userId, userId), eq(itemProgress.kind, 'lesson')))
      .orderBy(desc(itemProgress.updatedAt))
      .limit(1);
    return row?.path ?? null;
  }

  async isComplete(userId: string, path: string, lesson: string): Promise<boolean> {
    const [row] = await this.db
      .select({ state: itemProgress.state })
      .from(itemProgress)
      .where(and(eq(itemProgress.userId, userId), eq(itemProgress.kind, 'lesson'), eq(itemProgress.path, path), eq(itemProgress.item, lesson)));
    return row?.state === 'complete';
  }

  /** Grades a submission, keeps the latest answer per question, and completes the Lesson on a pass. */
  async submitCheckpoint(userId: string, path: string, lesson: string, answers: Record<string, Answer>): Promise<Grade | null> {
    const checkpoint = this.manifest.checkpoints[`${path}/${lesson}`];
    if (!checkpoint) return null;
    const result = grade(checkpoint.questions, answers);
    const now = this.clock.now();
    const rows = result.results
      .filter((r) => answers[r.id] !== undefined)
      .map((r) => ({ userId, path, lesson, questionId: r.id, answer: { value: answers[r.id] as Answer }, correct: r.correct, answeredAt: now }));
    if (rows.length) {
      await this.db
        .insert(checkpointAnswers)
        .values(rows)
        .onConflictDoUpdate({
          target: [checkpointAnswers.userId, checkpointAnswers.path, checkpointAnswers.lesson, checkpointAnswers.questionId],
          set: { answer: sql`excluded.answer`, correct: sql`excluded.correct`, answeredAt: now },
        });
    }
    await this.record(userId, path, lesson, result.passed ? 'complete' : 'in_progress');
    return result;
  }

  async savedAnswers(userId: string, path: string, lesson: string): Promise<Record<string, Answer>> {
    const rows = await this.db
      .select({ id: checkpointAnswers.questionId, answer: checkpointAnswers.answer })
      .from(checkpointAnswers)
      .where(and(eq(checkpointAnswers.userId, userId), eq(checkpointAnswers.path, path), eq(checkpointAnswers.lesson, lesson)));
    // Only answers that still fit the Checkpoint as it is now: Content edits may remove or change questions (#147).
    const questions = new Map((this.manifest.checkpoints[`${path}/${lesson}`]?.questions ?? []).map((q) => [q.id, q]));
    return Object.fromEntries(rows.filter((r) => questions.has(r.id) && fitsQuestion(questions.get(r.id)!, r.answer.value)).map((r) => [r.id, r.answer.value]));
  }
}
