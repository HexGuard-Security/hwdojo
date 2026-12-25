import type { ServerManifest } from '@hwdojo/content';
import { type Clock, formatMoney } from '@hwdojo/shared';
import { type SQL, sql } from 'drizzle-orm';
import { AGENT_ID } from '../authoring/tokens.ts';
import type { Db } from '../db.ts';
import { TEST_EMAIL_DOMAIN } from '../email/mailer.ts';
import { passEnd } from '../passes/ledger.ts';

/** One fixed table on /admin/metrics. Cells are plain values, so the CSV is the same data. */
export interface MetricsTable {
  id: string;
  title: string;
  question: string;
  columns: string[];
  rows: (string | number)[][];
}

export const RANGES = [7, 30, 90] as const;
export type Range = (typeof RANGES)[number];

/** Learners only: test-domain Accounts (smoke and e2e runs) never count. */
const real = (userColumn: SQL) => sql`exists (select 1 from users u where u.id = ${userColumn} and u.email not like ${`%@${TEST_EMAIL_DOMAIN}`})`;

/**
 * The five launch questions, as aggregate SQL over facts the platform already
 * keeps. No row ever names or identifies a Learner.
 */
export class MetricsReport {
  private readonly db: Db;
  private readonly manifest: ServerManifest;
  private readonly clock: Clock;
  constructor(db: Db, manifest: ServerManifest, clock: Clock) {
    this.db = db;
    this.manifest = manifest;
    this.clock = clock;
  }

  private async rows<T>(query: SQL): Promise<T[]> {
    return (await this.db.execute(query)).rows as T[];
  }

  async tables(days: Range): Promise<MetricsTable[]> {
    const now = this.clock.now();
    const since = new Date(now.getTime() - days * 86_400_000);
    const sinceDay = since.toISOString().slice(0, 10);
    return [
      await this.signUps(since, now),
      await this.pathDropOff(since),
      await this.labHealth(since, sinceDay),
      await this.labSteps(since),
      await this.passSales(since, sinceDay),
      await this.views('pages', 'Pages read', 'What do people read?', 'Page', sql`path`, sinceDay),
      await this.views('referrers', 'Referring sites', 'Where do readers come from?', 'Referring site', sql`referrer_host`, sinceDay, '(direct or this site)'),
      await this.views('campaigns', 'Campaigns (utm_source)', 'Which campaigns bring readers?', 'utm_source', sql`utm_source`, sinceDay, '(none)'),
      await this.views('countries', 'Countries', 'Where are readers?', 'Country', sql`country`, sinceDay, '(unknown)'),
      await this.views('devices', 'Devices', 'What do readers use?', 'Device', sql`device`, sinceDay),
    ];
  }

  /** How many Learners made progress in the range: whether the other totals say anything yet. */
  async activeLearners(days: Range): Promise<number> {
    const since = new Date(this.clock.now().getTime() - days * 86_400_000);
    const [r] = await this.rows<{ n: string }>(sql`
      select count(distinct p.user_id) as n from item_progress p
       where p.updated_at >= ${since.toISOString()}::timestamptz and ${real(sql`p.user_id`)}`);
    return Number(r?.n ?? 0);
  }

  private async signUps(since: Date, now: Date): Promise<MetricsTable> {
    const rows = await this.rows<{ day: string; n: string }>(sql`
      select to_char(d, 'YYYY-MM-DD') as day,
             (select count(*) from users u
               where u.created_at >= d and u.created_at < d + interval '1 day'
                 and u.email not like ${`%@${TEST_EMAIL_DOMAIN}`} and u.id <> ${AGENT_ID}) as n
        from generate_series(date_trunc('day', ${since.toISOString()}::timestamptz at time zone 'UTC'),
                             date_trunc('day', ${now.toISOString()}::timestamptz at time zone 'UTC'), interval '1 day') as d
       order by d desc`);
    return {
      id: 'sign-ups',
      title: 'Sign-ups',
      question: 'Are Visitors becoming Learners? New Accounts per day (UTC).',
      columns: ['Day', 'Sign-ups'],
      rows: rows.map((r) => [r.day, Number(r.n)]),
    };
  }

  private async pathDropOff(since: Date): Promise<MetricsTable> {
    const rows: (string | number)[][] = [];
    for (const path of this.manifest.paths) {
      for (const [i, item] of path.items.entries()) {
        const where = item.kind === 'lesson' ? sql`p.kind = 'lesson' and p.path = ${path.slug} and p.item = ${item.slug}` : sql`p.kind = 'lab' and p.path = '' and p.item = ${item.slug}`;
        const [r] = await this.rows<{ started: string; completed: string }>(sql`
          select count(*) filter (where p.updated_at >= ${since.toISOString()}::timestamptz) as started,
                 count(*) filter (where p.state = 'complete' and p.completed_at >= ${since.toISOString()}::timestamptz) as completed
            from item_progress p where ${where} and ${real(sql`p.user_id`)}`);
        rows.push([path.title, i + 1, item.title + (item.optional ? ' (optional)' : ''), item.kind === 'lesson' ? 'Lesson' : 'Lab', Number(r?.started ?? 0), Number(r?.completed ?? 0)]);
      }
    }
    return {
      id: 'path-drop-off',
      title: 'Path drop-off',
      question: 'Where do Learners stop in a Path? Learners active on each Item in the range, and those who completed it.',
      columns: ['Path', '#', 'Item', 'Kind', 'Started or active', 'Completed'],
      rows,
    };
  }

  private async labHealth(since: Date, sinceDay: string): Promise<MetricsTable> {
    const s = since.toISOString();
    const rows: (string | number)[][] = [];
    for (const lab of this.manifest.labs) {
      const [r] = await this.rows<{ opens: string; correct: string; wrong: string; sharing: string; done: string }>(sql`
        select
          (select coalesce(sum(count), 0) from daily_counters where metric = 'bench_open' and key = ${lab.slug} and day >= ${sinceDay}::date) as opens,
          (select count(*) from flag_attempts f where f.lab = ${lab.slug} and f.outcome = 'correct' and f.attempted_at >= ${s}::timestamptz and ${real(sql`f.user_id`)}) as correct,
          (select count(*) from flag_attempts f where f.lab = ${lab.slug} and f.outcome = 'wrong' and f.attempted_at >= ${s}::timestamptz and ${real(sql`f.user_id`)}) as wrong,
          (select count(*) from sharing_events e where e.lab = ${lab.slug} and e.created_at >= ${s}::timestamptz and ${real(sql`e.submitter_id`)}) as sharing,
          (select count(*) from item_progress p where p.kind = 'lab' and p.path = '' and p.item = ${lab.slug} and p.state = 'complete' and p.completed_at >= ${s}::timestamptz and ${real(sql`p.user_id`)}) as done`);
      rows.push([lab.title ?? lab.slug, lab.access === 'paid' ? 'Paid' : 'Free', Number(r?.opens ?? 0), Number(r?.correct ?? 0), Number(r?.wrong ?? 0), Number(r?.sharing ?? 0), Number(r?.done ?? 0)]);
    }
    return {
      id: 'lab-health',
      title: 'Lab health',
      question: 'Do Labs work? Bench opens (all, counted without an Account), Flags and completions.',
      columns: ['Lab', 'Access', 'Bench opens', 'Flags accepted', 'Flags rejected', 'Sharing events', 'Completed'],
      rows,
    };
  }

  private async labSteps(since: Date): Promise<MetricsTable> {
    const rows: (string | number)[][] = [];
    for (const lab of this.manifest.labs) {
      for (const [i, step] of lab.steps.entries()) {
        const [r] = await this.rows<{ n: string }>(sql`
          select count(*) as n from step_progress s
           where s.lab = ${lab.slug} and s.step = ${step.slug} and s.met_at >= ${since.toISOString()}::timestamptz and ${real(sql`s.user_id`)}`);
        rows.push([lab.title ?? lab.slug, i + 1, step.title, Number(r?.n ?? 0)]);
      }
    }
    return { id: 'lab-steps', title: 'Lab Steps', question: 'Where do Learners get stuck in a Lab? Learners who met each Step.', columns: ['Lab', '#', 'Step', 'Learners who met it'], rows };
  }

  private async passSales(since: Date, sinceDay: string): Promise<MetricsTable> {
    const s = since.toISOString();
    const offers = await this.rows<{ key: string; n: string }>(sql`
      select key, sum(count) as n from daily_counters where metric = 'pass_offer_view' and day >= ${sinceDay}::date group by key order by key`);
    const bought = await this.rows<{ plan: string; currency: 'INR' | 'USD'; n: string; amount: string }>(sql`
      select plan, currency, count(*) as n, sum(amount_minor) as amount from purchases p
       where p.status in ('paid', 'refunded') and p.paid_at >= ${s}::timestamptz and (p.user_id is null or ${real(sql`p.user_id`)})
       group by plan, currency order by plan, currency`);
    const refunded = await this.rows<{ plan: string; currency: 'INR' | 'USD'; n: string; amount: string }>(sql`
      select plan, currency, count(*) as n, sum(amount_minor) as amount from purchases p
       where p.status = 'refunded' and p.refunded_at >= ${s}::timestamptz and (p.user_id is null or ${real(sql`p.user_id`)})
       group by plan, currency order by plan, currency`);
    const [grants] = await this.rows<{ n: string; revoked: string }>(sql`
      select count(*) filter (where e.acquired_at >= ${s}::timestamptz) as n,
             count(*) filter (where e.cancel_reason = 'revoked' and e.cancelled_at >= ${s}::timestamptz) as revoked
        from pass_entries e where e.source = 'grant' and ${real(sql`e.user_id`)}`);
    const place = (key: string) => (key === 'pricing' ? 'Pricing page' : key.startsWith('bench:') ? `Bench without a Pass: ${key.slice(6)}` : key);
    return {
      id: 'pass-sales',
      title: 'Pass sales',
      question: 'Do Passes sell? Offer views (counted without an Account), Purchases, Refunds and Grants.',
      columns: ['What', 'Detail', 'Count', 'Amount'],
      rows: [
        ...offers.map((o) => ['Pass offer views', place(o.key), Number(o.n), '']),
        ...bought.map((b) => ['Purchases', `${b.plan} · ${b.currency}`, Number(b.n), formatMoney(Number(b.amount), b.currency, 'code')]),
        ...refunded.map((b) => ['Refunds', `${b.plan} · ${b.currency}`, Number(b.n), formatMoney(Number(b.amount), b.currency, 'code')]),
        ['Grants', 'added', Number(grants?.n ?? 0), ''],
        ['Grants', 'revoked', Number(grants?.revoked ?? 0), ''],
      ],
    };
  }

  private async views(id: string, title: string, question: string, label: string, column: SQL, sinceDay: string, empty = '(none)'): Promise<MetricsTable> {
    const rows = await this.rows<{ k: string; n: string }>(sql`
      select ${column} as k, sum(views) as n from page_views_daily where day >= ${sinceDay}::date group by 1 order by 2 desc, 1 limit 100`);
    return { id, title, question: `${question} Page views (top 100).`, columns: [label, 'Views'], rows: rows.map((r) => [r.k || empty, Number(r.n)]) };
  }

  /** The read-only content view: the deployed Release and every Path and Lab with Learner counts. */
  /**
   * The admin Overview dashboard (#282): the range's totals against the period before it, daily
   * series, and where readers come from. All aggregate: page views carry no identifier, so these
   * are views, never visitors. Test-domain Accounts never count.
   */
  async dashboard(days: Range) {
    const now = this.clock.now();
    const dayMs = 86_400_000;
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const from = today - (days - 1) * dayMs;
    const prevFrom = from - days * dayMs;
    const [cur, prev] = [
      { a: iso(from), b: iso(today), t0: new Date(from).toISOString(), t1: now.toISOString() },
      { a: iso(prevFrom), b: iso(from - dayMs), t0: new Date(prevFrom).toISOString(), t1: new Date(from).toISOString() },
    ];
    const notTest = sql`email not like ${`%@${TEST_EMAIL_DOMAIN}`} and id <> ${AGENT_ID}`;
    const one = async (query: SQL) => Number((await this.rows<{ n: string | null }>(query))[0]?.n ?? 0);
    const totals = async (r: typeof cur) => ({
      views: await one(sql`select coalesce(sum(views), 0) as n from page_views_daily where day between ${r.a}::date and ${r.b}::date`),
      signUps: await one(sql`select count(*) as n from users where ${notTest} and created_at >= ${r.t0}::timestamptz and created_at < ${r.t1}::timestamptz`),
      sales: await one(sql`select count(*) as n from purchases p where p.status = 'paid' and p.paid_at >= ${r.t0}::timestamptz and p.paid_at < ${r.t1}::timestamptz and (p.user_id is null or ${real(sql`p.user_id`)})`),
      benchOpens: await one(sql`select coalesce(sum(count), 0) as n from daily_counters where metric = 'bench_open' and day between ${r.a}::date and ${r.b}::date`),
    });
    const revenue = (
      await this.rows<{ currency: 'INR' | 'USD'; amount: string }>(sql`
        select currency, sum(amount_minor) as amount from purchases p
         where p.status = 'paid' and p.paid_at >= ${cur.t0}::timestamptz and (p.user_id is null or ${real(sql`p.user_id`)})
         group by currency order by currency`)
    ).map((r) => ({ currency: r.currency, amountMinor: Number(r.amount), formatted: formatMoney(Number(r.amount), r.currency) }));

    // Active Passes now, by the ledger arithmetic.
    const entries = await this.rows<{ user_id: string; acquired_at: string; months: string; days: string; cancelled_at: string | null }>(sql`
      select e.user_id, e.acquired_at, e.months, e.days, e.cancelled_at from pass_entries e where ${real(sql`e.user_id`)}`);
    const byUser = new Map<string, { acquiredAt: Date; months: number; days: number; cancelled: boolean }[]>();
    for (const e of entries) {
      const list = byUser.get(e.user_id) ?? [];
      list.push({ acquiredAt: new Date(e.acquired_at), months: Number(e.months), days: Number(e.days), cancelled: e.cancelled_at !== null });
      byUser.set(e.user_id, list);
    }
    const activePasses = [...byUser.values()].filter((list) => (passEnd(list)?.getTime() ?? 0) > now.getTime()).length;

    const daily = await this.rows<{ day: string; views: string; sign_ups: string }>(sql`
      select to_char(d, 'YYYY-MM-DD') as day,
             (select coalesce(sum(v.views), 0) from page_views_daily v where v.day = d::date) as views,
             (select count(*) from users u where u.email not like ${`%@${TEST_EMAIL_DOMAIN}`} and u.id <> ${AGENT_ID}
                and u.created_at >= d and u.created_at < d + interval '1 day') as sign_ups
        from generate_series(${cur.a}::date::timestamp, ${cur.b}::date::timestamp, interval '1 day') as d
       order by d`);
    const top = async (column: SQL, limit: number) =>
      (
        await this.rows<{ key: string; n: string }>(sql`
          select ${column} as key, sum(views) as n from page_views_daily
           where day between ${cur.a}::date and ${cur.b}::date
           group by 1 order by 2 desc, 1 limit ${limit}`)
      ).map((r) => ({ key: r.key, views: Number(r.n) }));

    return {
      days,
      from: cur.a,
      to: cur.b,
      generatedAt: now.toISOString(),
      current: await totals(cur),
      previous: await totals(prev),
      revenue,
      activePasses,
      daily: daily.map((d) => ({ day: d.day, views: Number(d.views), signUps: Number(d.sign_ups) })),
      countries: await top(sql`country`, 250),
      pages: await top(sql`path`, 8),
      referrers: await top(sql`referrer_host`, 8),
      devices: await top(sql`device`, 3),
    };
  }

  async content(release: { revision: string | null; name: string | null }) {
    const paths = [];
    for (const path of this.manifest.paths) {
      const required = path.items.filter((i) => !i.optional);
      const match = (items: typeof path.items) =>
        items.length === 0
          ? sql`false`
          : sql.join(
              items.map((i) => (i.kind === 'lesson' ? sql`(p.kind = 'lesson' and p.path = ${path.slug} and p.item = ${i.slug})` : sql`(p.kind = 'lab' and p.path = '' and p.item = ${i.slug})`)),
              sql` or `,
            );
      const [r] = await this.rows<{ in_progress: string; complete: string }>(sql`
        select count(*) filter (where done < ${required.length}) as in_progress, count(*) filter (where done >= ${required.length}) as complete
          from (select p.user_id, count(*) filter (where p.state = 'complete' and (${match(required)})) as done
                  from item_progress p where (${match(path.items)}) and ${real(sql`p.user_id`)} group by p.user_id) t`);
      paths.push({ slug: path.slug, title: path.title, status: path.status, items: path.items.length, inProgress: Number(r?.in_progress ?? 0), complete: Number(r?.complete ?? 0) });
    }
    const labs = [];
    for (const lab of this.manifest.labs) {
      const [r] = await this.rows<{ in_progress: string; complete: string }>(sql`
        select
          (select count(*) from bench_opens b where b.lab = ${lab.slug} and ${real(sql`b.user_id`)}
              and not exists (select 1 from item_progress p where p.user_id = b.user_id and p.kind = 'lab' and p.path = '' and p.item = ${lab.slug} and p.state = 'complete')) as in_progress,
          (select count(*) from item_progress p where p.kind = 'lab' and p.path = '' and p.item = ${lab.slug} and p.state = 'complete' and ${real(sql`p.user_id`)}) as complete`);
      labs.push({ slug: lab.slug, title: lab.title ?? lab.slug, status: lab.status, access: lab.access, inProgress: Number(r?.in_progress ?? 0), complete: Number(r?.complete ?? 0) });
    }
    return { release: { ...release, contentSet: this.manifest.contentSet }, paths, labs };
  }
}

/** CSV with every cell quoted when needed; a leading =+-@ is neutralised so spreadsheets don't run it. */
export function toCsv(table: MetricsTable): string {
  const cell = (v: string | number) => {
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [table.columns, ...table.rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
