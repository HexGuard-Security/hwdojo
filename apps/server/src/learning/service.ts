import type { Clock } from '@hwdojo/shared';
import type { ItemProgress, ServerManifest } from '@hwdojo/content';
import { lessonKey } from '@hwdojo/content/model';
import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { TEST_EMAIL_DOMAIN } from '../email/mailer.ts';
import type { Passes } from '../passes/service.ts';
import { benchOpens, checkpointAnswers, itemProgress, stepProgress, users } from '../schema.ts';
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
  private passes: Pick<Passes, 'hasPass'>;
  private readonly roadmapLessons = new Set<string>();
  private readonly roadmapLabs = new Set<string>();

  constructor(db: Db, manifest: ServerManifest, clock: Clock, passes: Pick<Passes, 'hasPass'>) {
    this.db = db;
    this.manifest = manifest;
    this.clock = clock;
    this.passes = passes;

    // Index this release once. A published item may have left the curriculum.
    const lessons = new Set(manifest.lessons.filter((l) => l.status === 'published').map((l) => lessonKey(l.path, l.lesson)));
    const labs = new Set(manifest.labs.filter((l) => l.status === 'published').map((l) => l.slug));
    for (const path of manifest.paths) {
      if (path.status !== 'published') continue;
      for (const item of path.items) {
        if (item.kind === 'lesson') {
          const key = lessonKey(path.slug, item.slug);
          if (lessons.has(key)) this.roadmapLessons.add(key);
        } else if (labs.has(item.slug)) this.roadmapLabs.add(item.slug);
      }
    }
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

  /** A Bench open only touches recency on conflict, even if a concurrent submission completed the Lab. */
  async recordLabOpen(userId: string, lab: string): Promise<boolean> {
    const [item] = await this.db
      .insert(itemProgress)
      .values({ userId, kind: 'lab', path: '', item: lab, state: 'in_progress', updatedAt: this.clock.now() })
      .onConflictDoUpdate({
        target: [itemProgress.userId, itemProgress.kind, itemProgress.path, itemProgress.item],
        set: { updatedAt: sql`greatest(${itemProgress.updatedAt}, excluded.updated_at)` },
      })
      .returning({ state: itemProgress.state });
    return item?.state === 'complete';
  }

  /** Only the Learner's own progress. Older visits predate in-progress Lab items. */
  async labProgress(userId: string) {
    const labs = await this.labActivity(userId, this.manifest.labs.filter((lab) => lab.status !== 'retired'));
    const hasPass = labs.some((lab) => lab.access === 'paid') && (await this.passes.hasPass(userId));
    return labs.map(({ slug, state, met, access }) => ({ slug, state, met, accessible: access === 'free' || hasPass }));
  }

  /** Use the same Step order, recency and verified completion rules on the dashboard and Lab pages. */
  private async labActivity(userId: string, labs: ServerManifest['labs'], onEvent?: (at: Date) => void) {
    const [opens, items, steps] = await Promise.all([
      this.db.select({ lab: benchOpens.lab, at: benchOpens.firstOpenedAt }).from(benchOpens).where(eq(benchOpens.userId, userId)),
      this.db
        .select({ lab: itemProgress.item, state: itemProgress.state, at: itemProgress.updatedAt, completedAt: itemProgress.completedAt })
        .from(itemProgress)
        .where(and(eq(itemProgress.userId, userId), eq(itemProgress.kind, 'lab'), eq(itemProgress.path, ''))),
      this.db
        .select({ lab: stepProgress.lab, step: stepProgress.step, at: stepProgress.metAt })
        .from(stepProgress)
        .where(eq(stepProgress.userId, userId)),
    ]);
    const known = new Map(labs.map((lab) => [lab.slug, lab.steps]));
    const activity = new Map<string, { latest: number; complete: boolean; completedAt: Date | null; met: Set<string> }>();
    function touch(slug: string, at: Date) {
      const entry = activity.get(slug) ?? { latest: at.getTime(), complete: false, completedAt: null, met: new Set<string>() };
      entry.latest = Math.max(entry.latest, at.getTime());
      activity.set(slug, entry);
      onEvent?.(at);
      return entry;
    }
    for (const { lab, at } of opens) if (known.has(lab)) touch(lab, at);
    for (const { lab, at, state, completedAt } of items) {
      if (!known.has(lab)) continue;
      const entry = touch(lab, at);
      entry.complete = state === 'complete';
      if (entry.complete && completedAt) {
        entry.completedAt = completedAt;
        onEvent?.(completedAt);
      }
    }
    // Only current Steps count for recency. Their ticks never establish completion (ADR 0008).
    for (const { lab, step, at } of steps) {
      if (known.get(lab)?.some((s) => s.slug === step)) touch(lab, at).met.add(step);
    }
    const active = labs.filter((lab) => activity.has(lab.slug));
    active.sort((a, b) => activity.get(b.slug)!.latest - activity.get(a.slug)!.latest || a.slug.localeCompare(b.slug, 'en'));
    return active.map(({ slug, steps, access }) => {
      const entry = activity.get(slug)!;
      return {
        slug,
        state: entry.complete ? ('complete' as const) : ('in-progress' as const),
        met: steps.filter((step) => entry.met.has(step.slug)).map((step) => step.slug),
        access,
        updatedAt: new Date(entry.latest).toISOString(),
        completedAt: entry.completedAt?.toISOString() ?? null,
      };
    });
  }

  /** Rank only server-verified Labs. The primary key allows one row per Learner and Lab at path ''.
   * Compute the rank in Postgres so no other Learner's identity or result leaves the database. */
  private async labStanding(userId: string, published: string[]) {
    const ranked = this.db
      .select({
        id: itemProgress.userId,
        rank: sql<number>`rank() over (order by count(*) desc)`.mapWith(Number).as('position'),
        total: sql<number>`count(*) over ()`.mapWith(Number).as('total'),
      })
      .from(itemProgress)
      .innerJoin(users, eq(users.id, itemProgress.userId))
      .where(and(
        eq(itemProgress.kind, 'lab'), eq(itemProgress.path, ''), eq(itemProgress.state, 'complete'), inArray(itemProgress.item, published),
        sql`${users.banned} is not true and ${users.email} not like ${`%@${TEST_EMAIL_DOMAIN}`}`,
      ))
      .groupBy(itemProgress.userId)
      .as('ranked');
    const [own] = await this.db
      .select({ rank: ranked.rank, total: ranked.total })
      .from(ranked)
      .where(and(eq(ranked.id, userId), gte(ranked.total, 5)));
    return own ?? null;
  }

  /** My Dojo uses the current published curriculum and all published Labs, including standalone ones.
   * Keep UTC instants so the browser can group them into local days. Saved progress preserves the
   * latest touch, first completion, first Bench opens and saved Steps and Checkpoint responses. */
  async dojo(userId: string) {
    const dates = new Set<number>();
    const cutoff = this.clock.now().getTime() - 85 * 86_400_000; // Twelve weeks plus a day for local calendar boundaries.
    function note(at: Date) {
      if (at.getTime() >= cutoff) dates.add(at.getTime());
    }
    const published = this.manifest.labs.filter((lab) => lab.status === 'published');
    const [hasPass, labs, lessons, answers] = await Promise.all([
      this.passes.hasPass(userId),
      this.labActivity(userId, published, note),
      this.db
        .select({ path: itemProgress.path, slug: itemProgress.item, state: itemProgress.state, at: itemProgress.updatedAt, completedAt: itemProgress.completedAt })
        .from(itemProgress)
        .where(and(eq(itemProgress.userId, userId), eq(itemProgress.kind, 'lesson'))),
      this.db
        .select({ path: checkpointAnswers.path, slug: checkpointAnswers.lesson, question: checkpointAnswers.questionId, at: checkpointAnswers.answeredAt })
        .from(checkpointAnswers)
        .where(and(eq(checkpointAnswers.userId, userId), gte(checkpointAnswers.answeredAt, new Date(cutoff)))),
    ]);
    const items = [
      ...labs.map(({ access, ...lab }) => ({ ...lab, kind: 'lab' as const, path: '', accessible: access === 'free' || hasPass })),
      ...lessons.filter(({ path, slug }) => this.roadmapLessons.has(lessonKey(path, slug))).map(({ path, slug, state, at, completedAt }) => {
        note(at);
        if (completedAt) note(completedAt);
        return {
          kind: 'lesson' as const,
          path, slug, accessible: true, met: [],
          state: state === 'complete' ? ('complete' as const) : ('in-progress' as const),
          updatedAt: at.toISOString(),
          completedAt: completedAt?.toISOString() ?? null,
        };
      }),
    ];
    for (const { path, slug, question, at } of answers) {
      const key = lessonKey(path, slug);
      if (this.roadmapLessons.has(key) && this.manifest.checkpoints[key]?.questions.some((q) => q.id === question)) note(at);
    }
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.path.localeCompare(b.path) || a.slug.localeCompare(b.slug));
    const events = [...dates].sort((a, b) => a - b).map((at) => new Date(at).toISOString());
    const cohort = labs.some((lab) => lab.state === 'complete') ? await this.labStanding(userId, published.map((lab) => lab.slug)) : null;
    return { hasPass, items, events, cohort };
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

  /** One snapshot across all published Paths. Shared Labs have one row with an empty path. */
  async roadmap(userId: string) {
    const rows = await this.db
      .select({ kind: itemProgress.kind, path: itemProgress.path, slug: itemProgress.item, state: itemProgress.state })
      .from(itemProgress)
      .where(eq(itemProgress.userId, userId))
      .orderBy(desc(itemProgress.updatedAt), itemProgress.path, itemProgress.item);
    const items: (ItemProgress & { path: string })[] = [];
    let recent: string | null = null;
    for (const { kind, path, slug, state } of rows) {
      if (kind === 'lesson') {
        if (!this.roadmapLessons.has(lessonKey(path, slug))) continue;
        recent ??= path;
      } else if (kind !== 'lab' || path !== '' || !this.roadmapLabs.has(slug)) continue;
      items.push({ kind, path, slug, state: state === 'complete' ? 'complete' : 'in-progress' });
    }
    return { items, recent };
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
