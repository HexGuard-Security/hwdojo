import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { Clock } from '@hwdojo/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { type MetricsReport, RANGES, type Range, toCsv } from '../metrics/report.ts';
import { canEditContent, canUse, isStaff, sectionsFor, type SectionId } from '@hwdojo/shared/admin-access';
import { type ContentAdmin, MAX_IMAGE_BYTES, MEDIA_TYPES } from '../content/admin.ts';
import { MIME, sniff } from '../content/media.ts';
import { createBody, readCapped, saveBody } from '../content/inputs.ts';
import type { ContentHistory } from '../content/history.ts';
import type { ContentLocks } from '../content/locks.ts';
import type { PreviewRenderer } from '../content/preview.ts';
import type { Releases } from '../content/releases.ts';
import type { Schedules } from '../content/schedules.ts';
import type { SitePagesAdmin } from '../content/site-pages.ts';
import type { RedirectsAdmin } from '../content/redirects.ts';
import type { LinkChecker } from '../content/link-check.ts';
import { STATES, type Support } from '../support/service.ts';
import type { EmailProblems } from '../support/email-problems.ts';
import { type CampaignError, type Campaigns, audienceSchema } from '../marketing/campaigns.ts';
import type { PaymentsReport } from '../payments/report.ts';
import type { Refunds } from '../payments/refunds.ts';
import type { SearchConsole } from '../search-console/service.ts';
import type { PricingSettingsAdmin } from '../settings/pricing.ts';
import type { SiteNoticeAdmin } from '../settings/notice.ts';
import { type ContentReviews, MAX_COMMENT } from '../content/reviews.ts';
import { SITE_PAGES } from '@hwdojo/content/model';
import type { Context, MiddlewareHandler } from 'hono';
import { ROLES, parseRoles } from './roles.ts';
import { BADGE_KINDS } from '../community/badges.ts';
import { type Moderation, type ModerationError, SUSPENSION_DAYS } from '../community/moderation.ts';
import { type Admin, type AdminError, DIRECTORY_FILTERS, DIRECTORY_SORTS, type DirectoryFilter, type DirectorySort } from './service.ts';

export const RECENT_SIGN_IN_MS = 12 * 60 * 60 * 1000;

type Viewer = { id: string; role: string | null; sessionCreatedAt: Date };
type Env = { Variables: { viewer: Viewer } };

const reason = z.string().trim().min(3, 'A reason is required').max(500);
const errorStatus: Record<AdminError, 400 | 404 | 409> = { NOT_FOUND: 404, SELF_DISABLE: 409, SELF_DEMOTE: 409, LAST_ADMIN: 409, NO_CHANGE: 409, NOT_REVOCABLE: 409, SELF_RESET: 409 };

/**
 * /api/admin: a 404 to anyone without a role (Admin, Editor or Reviewer); a role holder also needs
 * a sign-in within about 12 hours. No Cloudflare Access in front, so outsiders never see that the
 * admin exists. Each route then checks that the viewer's roles may use its section (spec #139,
 * ticket #141): Accounts, sharing, the audit log and metrics are Admin-only; content state is for
 * every role.
 */
export function adminRoutes(
  admin: Admin,
  opts: {
    clock: Clock;
    origin: string;
    viewerOf(request: Request): Promise<Viewer | null>;
    /** /metrics and /content (read-only). */
    report?: MetricsReport;
    release?: { revision: string | null; name: string | null };
    /** Content Releases and Publish (#143). */
    releases?: Releases;
    /** The Content list, Drafts and Publish checks (#144). */
    content?: ContentAdmin;
    /** Exact preview's renderer (#146). */
    preview?: PreviewRenderer;
    /** Soft locks on items being edited (#148). */
    locks?: ContentLocks;
    /** History, compare and restore (#149). */
    history?: ContentHistory;
    /** Publish at… (#150). */
    schedules?: Schedules;
    /** Search & links: the site pages' search fields (#157). */
    sitePages?: SitePagesAdmin;
    /** Search & links: redirects, and slug changes (#158). */
    redirects?: RedirectsAdmin;
    /** Search & links: broken external links and the most-requested missing pages (#159). */
    linkCheck?: LinkChecker;
    missingPages?: (days?: number) => Promise<{ path: string; count: number; lastDay: string }[]>;
    /** Search & links: the Search Console report and URL inspection (#160). */
    searchConsole?: SearchConsole;
    /** Settings (#164): Pass prices and checkout, and the server's settings shown read-only. */
    settings?: { pricing: PricingSettingsAdmin; notice: SiteNoticeAdmin; server: () => { name: string; value: string; source: string }[] };
    /** The Support inbox (#163): Admin-only. */
    support?: Support;
    /** Payments: the list, totals, export and stuck Purchases (#167). */
    payments?: PaymentsReport;
    /** Refund… and Receipts (#168). */
    refunds?: Refunds;
    /** Email problems under Support (#166). */
    emailProblems?: EmailProblems;
    /** Ask for review and comments (#151). */
    reviews?: ContentReviews;
    /** Campaigns (#171): Admin-only. */
    campaigns?: Campaigns;
    /** The HW101 forum's moderation (plan 3a): Admins and Moderators. */
    moderation?: Moderation;
  },
) {
  const app = new Hono<Env>();

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    // To anyone without a role (signed out included), the admin doesn't exist: 404, before anything else.
    const viewer = await opts.viewerOf(c.req.raw);
    if (!viewer || !isStaff(parseRoles(viewer.role))) return c.json({ code: 'NOT_FOUND' }, 404);
    if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    if (opts.clock.now().getTime() - viewer.sessionCreatedAt.getTime() > RECENT_SIGN_IN_MS) {
      return c.json({ code: 'RECENT_SIGN_IN_REQUIRED' }, 401);
    }
    c.set('viewer', viewer);
    // A Moderator with no other role uses the Community section and nothing else, whatever a route forgets.
    const roles = parseRoles(viewer.role);
    const path = c.req.path.replace(/^\/api\/admin/, '');
    if (roles.every((r) => r === 'moderator') && !/^\/(me|community)(\/|$)/.test(path)) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
    await next();
  });

  /** Refuses viewers whose roles may not use this section. */
  const section =
    (id: SectionId): MiddlewareHandler<Env> =>
    async (c, next) => {
      if (!canUse(parseRoles(c.get('viewer').role), id)) return c.json({ code: 'ADMIN_REQUIRED', section: id }, 403);
      await next();
    };
  app.use('/accounts', section('accounts'));
  app.use('/accounts/*', section('accounts'));
  app.use('/sharing', section('accounts'));
  app.use('/audit', section('accounts'));
  app.use('/dashboard', section('metrics'));
  app.use('/metrics', section('metrics'));
  app.use('/metrics/*', section('metrics'));
  app.use('/content', section('content'));
  app.use('/content/*', section('content'));
  app.use('/releases', section('releases'));
  app.use('/payments', section('payments'));
  app.use('/payments/*', section('payments'));
  app.use('/campaigns', section('campaigns'));
  app.use('/campaigns/*', section('campaigns'));
  app.use('/support', section('support'));
  app.use('/support/*', section('support'));
  app.use('/settings', section('settings'));
  app.use('/settings/*', section('settings'));
  app.use('/releases/*', section('releases'));
  app.use('/community', section('community'));
  app.use('/community/*', section('community'));

  // The HW101 forum (plan 3a): the report queue, hiding posts, locking and moving threads, suspensions.
  const moderation = opts.moderation;
  if (moderation) {
    const modStatus: Record<ModerationError, 400 | 403 | 404 | 409> = { NOT_FOUND: 404, NO_CHANGE: 409, NO_CATEGORY: 400, SELF: 409, STAFF: 403, NO_VILLAGE: 400 };
    const done = (c: Context<Env>, error: ModerationError | null) => (error ? c.json({ code: error }, modStatus[error]) : c.json({ ok: true }));
    const idOf = (raw: string) => (/^\d{1,15}$/.test(raw) ? Number(raw) : null);
    const withReason = <T extends z.ZodRawShape>(shape: T) => z.object({ reason, ...shape }).strict();
    const bodyOf = async <S extends z.ZodTypeAny>(c: Context<Env>, schema: S) => schema.safeParse(await c.req.json().catch(() => null));
    const actor = (c: Context<Env>) => c.get('viewer').id;

    app.get('/community/reports', async (c) => c.json(await moderation.queue()));
    app.get('/community/actions', async (c) => c.json(await moderation.actions()));
    app.get('/community/images/:id', async (c) => {
      const bytes = await moderation.image(c.req.param('id'));
      if (!bytes) return c.json({ code: 'NOT_FOUND' }, 404);
      return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    });
    app.get('/community/members/:handle', async (c) => {
      const found = await moderation.member(c.req.param('handle'));
      return found ? c.json(found) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.get('/community/invites', async (c) => {
      if (!parseRoles(c.get('viewer').role).includes('admin')) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
      return c.json(await moderation.invites());
    });
    for (const [path, run] of [
      ['/community/posts/:id/hide', (a: string, id: number, r: string) => moderation.hide(a, id, r)],
      ['/community/posts/:id/unhide', (a: string, id: number, r: string) => moderation.unhide(a, id, r)],
      ['/community/posts/:id/dismiss', (a: string, id: number, r: string) => moderation.dismiss(a, id, r)],
      ['/community/threads/:id/lock', (a: string, id: number, r: string) => moderation.lock(a, id, r, true)],
      ['/community/threads/:id/unlock', (a: string, id: number, r: string) => moderation.lock(a, id, r, false)],
    ] as const) {
      app.post(path, async (c) => {
        const id = idOf(c.req.param('id') ?? '');
        const parsed = await bodyOf(c, withReason({}));
        if (id === null) return c.json({ code: 'NOT_FOUND' }, 404);
        if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
        return done(c, await run(actor(c), id, parsed.data.reason));
      });
    }
    app.post('/community/threads/:id/move', async (c) => {
      const id = idOf(c.req.param('id'));
      const parsed = await bodyOf(c, withReason({ category: z.string().max(60) }));
      if (id === null) return c.json({ code: 'NOT_FOUND' }, 404);
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      return done(c, await moderation.move(actor(c), id, parsed.data.category, parsed.data.reason));
    });
    app.post('/community/members/:handle/suspend', async (c) => {
      const parsed = await bodyOf(c, withReason({ days: z.union([z.literal(SUSPENSION_DAYS[0]), z.literal(SUSPENSION_DAYS[1]), z.literal(SUSPENSION_DAYS[2]), z.null()]) }));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      return done(c, await moderation.suspend(actor(c), c.req.param('handle'), parsed.data.days, parsed.data.reason));
    });
    app.get('/community/villages', (c) => c.json({ villages: moderation.villages }));
    for (const [path, run] of [
      ['/community/members/:handle/badges', moderation.awardBadge.bind(moderation)],
      ['/community/members/:handle/badges/remove', moderation.removeBadge.bind(moderation)],
    ] as const) {
      app.post(path, async (c) => {
        const parsed = await bodyOf(c, withReason({ village: z.string().max(100), kind: z.enum(BADGE_KINDS) }));
        if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
        return done(c, await run(actor(c), c.req.param('handle') ?? '', parsed.data.village, parsed.data.kind, parsed.data.reason));
      });
    }
    app.post('/community/members/:handle/unsuspend', async (c) => {
      const parsed = await bodyOf(c, withReason({}));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      return done(c, await moderation.unsuspend(actor(c), c.req.param('handle'), parsed.data.reason));
    });
  }

  app.get('/me', async (c) => {
    const roles = parseRoles(c.get('viewer').role);
    return c.json({ id: c.get('viewer').id, roles, sections: sectionsFor(roles), authorName: await admin.authorName(c.get('viewer').id) });
  });

  // The public name on Articles an Editor or Admin writes (#155). Never an email address.
  app.post('/me/author-name', async (c) => {
    if (!canEditContent(parseRoles(c.get('viewer').role))) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
    const parsed = z.object({ name: z.string().trim().min(2, 'Use at least 2 characters').max(80).refine((n) => !n.includes('@'), 'An author name can’t be an email address') }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
    await admin.setAuthorName(c.get('viewer').id, parsed.data.name);
    return c.json({ authorName: parsed.data.name });
  });

  app.get('/accounts', async (c) => {
    const q = (c.req.query('email') ?? '').trim();
    if (q.length < 2) return c.json({ accounts: [] });
    return c.json({ accounts: await admin.search(q.slice(0, 200)) });
  });

  // The Accounts table and its summary counts (#281).
  app.get('/accounts/directory', async (c) => {
    const filter = c.req.query('filter') ?? 'all';
    const sort = c.req.query('sort') ?? 'joined';
    if (!(DIRECTORY_FILTERS as readonly string[]).includes(filter) || !(DIRECTORY_SORTS as readonly string[]).includes(sort)) return c.json({ code: 'BAD_REQUEST' }, 400);
    return c.json(await admin.directory(filter as DirectoryFilter, sort as DirectorySort));
  });

  app.get('/accounts/:id', async (c) => {
    const account = await admin.account(c.req.param('id'));
    return account ? c.json(account) : c.json({ code: 'NOT_FOUND' }, 404);
  });

  const disableBody = z.object({ disabled: z.boolean(), reason });
  app.post('/accounts/:id/disabled', async (c) => {
    const parsed = disableBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
    const error = await admin.setDisabled(c.get('viewer').id, c.req.param('id'), parsed.data.disabled, parsed.data.reason);
    return error ? c.json({ code: error }, errorStatus[error]) : c.json({ ok: true });
  });

  // A Learner locked out of two-step sign-in (no authenticator, no backup codes): Admins turn it off.
  app.post('/accounts/:id/two-step/reset', async (c) => {
    const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
    const error = await admin.resetTwoStep(c.get('viewer').id, c.req.param('id'), parsed.data.reason);
    return error ? c.json({ code: error }, errorStatus[error]) : c.json({ ok: true });
  });

  const roleBody = z.object({ role: z.enum(ROLES), grant: z.boolean(), reason });
  app.post('/accounts/:id/roles', async (c) => {
    const parsed = roleBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
    const error = await admin.setRole(c.get('viewer').id, c.req.param('id'), parsed.data.role, parsed.data.grant, parsed.data.reason);
    return error ? c.json({ code: error }, errorStatus[error]) : c.json({ ok: true });
  });

  const grantBody = z
    .object({ months: z.number().int().min(0).max(24), days: z.number().int().min(0).max(366), reason })
    .refine((g) => g.months + g.days > 0, { message: 'Grant at least one day' });
  app.post('/accounts/:id/grants', async (c) => {
    const parsed = grantBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
    const error = await admin.grant(c.get('viewer').id, c.req.param('id'), parsed.data.months, parsed.data.days, parsed.data.reason);
    return error ? c.json({ code: error }, errorStatus[error]) : c.json({ ok: true });
  });

  const revokeBody = z.object({ reason });
  app.post('/accounts/:id/grants/:entry/revoke', async (c) => {
    const parsed = revokeBody.safeParse(await c.req.json().catch(() => null));
    const entry = Number(c.req.param('entry'));
    if (!parsed.success || !Number.isSafeInteger(entry)) return c.json({ code: 'BAD_REQUEST', message: parsed.error?.issues[0]?.message }, 400);
    const error = await admin.revoke(c.get('viewer').id, c.req.param('id'), entry, parsed.data.reason);
    return error ? c.json({ code: error }, errorStatus[error]) : c.json({ ok: true });
  });

  app.get('/sharing', async (c) => c.json({ events: await admin.sharing() }));

  const rangeOf = (q: string | undefined): Range | null => {
    const n = Number(q ?? 30);
    return (RANGES as readonly number[]).includes(n) ? (n as Range) : null;
  };
  app.get('/metrics', async (c) => {
    const days = rangeOf(c.req.query('days'));
    if (!opts.report || !days) return c.json({ code: days ? 'NOT_FOUND' : 'BAD_REQUEST' }, days ? 404 : 400);
    return c.json({ days, generatedAt: opts.clock.now().toISOString(), tables: await opts.report.tables(days) });
  });
  // The Overview dashboard (#282).
  app.get('/dashboard', async (c) => {
    const days = rangeOf(c.req.query('days'));
    if (!opts.report || !days) return c.json({ code: days ? 'NOT_FOUND' : 'BAD_REQUEST' }, days ? 404 : 400);
    return c.json(await opts.report.dashboard(days));
  });
  app.get('/metrics/:file{[a-z-]+\\.csv}', async (c) => {
    const days = rangeOf(c.req.query('days'));
    if (!opts.report || !days) return c.json({ code: days ? 'NOT_FOUND' : 'BAD_REQUEST' }, days ? 404 : 400);
    const id = c.req.param('file').replace(/\.csv$/, '');
    const table = (await opts.report.tables(days)).find((t) => t.id === id);
    if (!table) return c.json({ code: 'NOT_FOUND' }, 404);
    const day = opts.clock.now().toISOString().slice(0, 10);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="hwdojo-${id}-${days}d-${day}.csv"`);
    return c.body(toCsv(table));
  });
  app.get('/content', async (c) => {
    if (!opts.report) return c.json({ code: 'NOT_FOUND' }, 404);
    return c.json(await opts.report.content(opts.release ?? { revision: null, name: null }));
  });

  app.get('/audit', async (c) => c.json({ actions: await admin.recentActions() }));

  // ---- Content: list, Drafts, Publish, Retire and Restore (#143, #144) ----
  const releases = opts.releases;
  const content = opts.content;
  const editorOnly = (c: { get(k: 'viewer'): Viewer }) => canEditContent(parseRoles(c.get('viewer').role));
  const isAdmin = (c: { get(k: 'viewer'): Viewer }) => parseRoles(c.get('viewer').role).includes('admin');
  const idOf = (raw: string) => {
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  if (releases && content) {
    app.get('/content/items', async (c) => c.json({ items: await content.list(c.get('viewer').id) }));

    app.post('/content/items', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const parsed = createBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const result = await content.createDraft(parsed.data, c.get('viewer').id);
      return typeof result === 'string' ? c.json({ code: result }, result === 'SLUG_TAKEN' ? 409 : 400) : c.json(result, 201);
    });

    app.post('/content/items/:id/delete', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      if (!id) return c.json({ code: 'BAD_REQUEST' }, 400);
      const error = await content.deleteDraft(id, { id: c.get('viewer').id, admin: isAdmin(c) });
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : error === 'NOT_YOURS' ? 403 : 409) : c.json({ ok: true });
    });

    // ---- The editor (#145) ----
    app.get('/content/items/:id', async (c) => {
      const id = idOf(c.req.param('id'));
      const item = id ? await content.get(id) : null;
      if (!item) return c.json({ code: 'NOT_FOUND' }, 404);
      return c.json({ ...item, canEdit: editorOnly(c), lock: locks ? await locks.state(item.id, c.get('viewer').id) : { held: true } });
    });

    // ---- Soft lock (#148): the editor takes it on opening, checks in while open, lets go on leaving ----
    const locks = opts.locks;
    /** Writes need the lock; taking it also marks the holder active. */
    const holding = async (id: number, userId: string) => (locks ? locks.acquire(id, userId, { active: true }) : ({ held: true } as const));
    if (locks) {
      for (const [path, run] of [
        ['lock', (id: number, user: string) => locks.acquire(id, user)],
        ['lock/take-over', (id: number, user: string) => locks.takeOver(id, user)],
      ] as const) {
        app.post(`/content/items/:id/${path}`, async (c) => {
          if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
          const id = idOf(c.req.param('id'));
          if (!id || !(await content.get(id))) return c.json({ code: 'NOT_FOUND' }, 404);
          return c.json(await run(id, c.get('viewer').id));
        });
      }
      app.post('/content/items/:id/lock/release', async (c) => {
        const id = idOf(c.req.param('id'));
        if (id) await locks.release(id, c.get('viewer').id);
        return c.json({ ok: true });
      });
    }

    app.post('/content/items/:id/save', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      const parsed = saveBody.safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const lock = await holding(id, c.get('viewer').id);
      if (!lock.held) return c.json({ code: 'LOCKED', lock }, 409);
      const result = await content.save(id, parsed.data, c.get('viewer').id);
      return typeof result === 'string' ? c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409) : c.json(result);
    });

    const uploadStatus = (code: string) => (code === 'NOT_FOUND' || code === 'NO_SUCH_IMAGE' ? 404 : code === 'TOO_LARGE' ? 413 : code === 'BAD_IMAGE' ? 415 : 409);
    app.post('/content/items/:id/images', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      if (!id) return c.json({ code: 'BAD_REQUEST' }, 400);
      const lock = await holding(id, c.get('viewer').id);
      if (!lock.held) return c.json({ code: 'LOCKED', lock }, 409);
      const bytes = await readCapped(c.req.raw, MAX_IMAGE_BYTES);
      if (!bytes) return c.json({ code: 'TOO_LARGE' }, 413);
      const result = await content.addImage(id, (c.req.query('name') ?? 'image').slice(0, 200), bytes, c.get('viewer').id);
      return typeof result === 'string' ? c.json({ code: result }, uploadStatus(result)) : c.json(result, 201);
    });

    // ---- The media library (#153): everyone with Content browses; Editors and Admins upload, edit and delete ----
    const library = content.media;
    app.get('/content/media', async (c) => c.json({ images: await library.list((c.req.query('q') ?? '').slice(0, 100)) }));
    app.post('/content/media', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const bytes = await readCapped(c.req.raw, MAX_IMAGE_BYTES);
      if (!bytes) return c.json({ code: 'TOO_LARGE' }, 413);
      const result = await library.upload(bytes, (c.req.query('name') ?? 'image').slice(0, 200), c.get('viewer').id);
      return typeof result === 'string' ? c.json({ code: result }, uploadStatus(result)) : c.json(result, 201);
    });
    app.post('/content/media/:sha{[0-9a-f]{64}}/alt', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const parsed = z.object({ alt: z.string().max(300) }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const error = await library.setAlt(c.req.param('sha'), parsed.data.alt);
      return error ? c.json({ code: error }, 404) : c.json({ ok: true });
    });
    app.post('/content/media/:sha{[0-9a-f]{64}}/delete', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const error = await library.remove(c.req.param('sha'));
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json({ ok: true });
    });
    app.post('/content/items/:id/media', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      const parsed = z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }).safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const lock = await holding(id, c.get('viewer').id);
      if (!lock.held) return c.json({ code: 'LOCKED', lock }, 409);
      const result = await content.attach(id, parsed.data.sha256, c.get('viewer').id);
      return typeof result === 'string' ? c.json({ code: result }, uploadStatus(result)) : c.json(result);
    });

    app.get('/content/images/:sha{[0-9a-f]{64}}', async (c) => {
      const bytes = await content.image(c.req.param('sha'));
      if (!bytes) return c.json({ code: 'NOT_FOUND' }, 404);
      const type = sniff(bytes);
      // Sniffed, never trusted from a name; the sandbox stops an SVG's scripts if it's opened directly.
      return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
        'content-type': type ? MIME[type] : 'application/octet-stream',
        'cache-control': 'private, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        ...(type ? {} : { 'content-disposition': 'attachment' }),
      });
    });

    // ---- Exact preview (#146): staff only (this router's gate), never indexed or cached ----
    const renderer = opts.preview;
    if (renderer) {
      for (const [route, astro] of [
        ['/content/items/:id/preview', ''],
        ['/content/items/:id/preview/og.png', '/og.png'],
      ] as const) {
        app.get(route, async (c) => {
          const id = idOf(c.req.param('id'));
          const build = id ? await content.preview(id) : null;
          if (!build || (astro && build.preview.kind === 'problems')) return c.json({ code: 'NOT_FOUND' }, 404);
          return renderer(c, `/admin/preview/${id}${astro}`, build.preview);
        });
      }
    }
    app.get('/content/preview-media/:key{[0-9a-f]{24}}/:file{[A-Za-z0-9._-]+}', async (c) => {
      const dir = await content.previewMedia(c.req.param('key'));
      const file = dir && join(dir, c.req.param('file'));
      if (!file || !existsSync(file)) return c.json({ code: 'NOT_FOUND' }, 404);
      const ext = extname(file).slice(1).toLowerCase();
      return c.body(readFileSync(file), 200, { 'content-type': MEDIA_TYPES[ext] ?? 'application/octet-stream', 'cache-control': 'private, no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
    });

    // ---- History, compare and restore (#149) ----
    const history = opts.history;
    if (history) {
      app.get('/content/items/:id/history', async (c) => {
        const id = idOf(c.req.param('id'));
        const entries = id ? await history.list(id) : null;
        return entries ? c.json({ entries }) : c.json({ code: 'NOT_FOUND' }, 404);
      });
      const version = (raw: string | undefined) => (raw === 'live' ? 'live' : idOf(raw ?? ''));
      app.get('/content/items/:id/compare', async (c) => {
        const id = idOf(c.req.param('id'));
        const before = version(c.req.query('before'));
        const after = version(c.req.query('after'));
        if (!id || !before || !after) return c.json({ code: 'BAD_REQUEST' }, 400);
        const comparison = await history.compare(id, before, after);
        return comparison ? c.json(comparison) : c.json({ code: 'NOT_FOUND' }, 404);
      });
      app.post('/content/items/:id/restore', async (c) => {
        if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
        const id = idOf(c.req.param('id'));
        const parsed = z.object({ revision: z.number().int().positive() }).safeParse(await c.req.json().catch(() => null));
        if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        // Restoring writes the working Revision, so it needs the item's lock like any save.
        const lock = await holding(id, c.get('viewer').id);
        if (!lock.held) return c.json({ code: 'LOCKED', lock }, 409);
        const result = await history.restore(id, parsed.data.revision, c.get('viewer').id);
        if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409);
        return c.json(result, 201);
      });
    }

    app.get('/content/links', async (c) => c.json({ links: await content.links(c.req.query('q') ?? '') }));

    const withBody = z.object({ with: z.array(z.number().int().positive()).max(50).optional(), note: z.string().trim().max(500).optional() });
    app.post('/content/items/:id/check', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      const parsed = withBody.safeParse(await c.req.json().catch(() => ({})));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      return c.json(await content.check([id, ...(parsed.data.with ?? [])]));
    });

    app.post('/content/items/:id/publish', async (c) => {
      if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      const parsed = withBody.safeParse(await c.req.json().catch(() => ({})));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const ids = [id, ...(parsed.data.with ?? []).filter((x) => x !== id)];
      // The same checks the dialog showed, again on the server: anything that blocks, refuses.
      const check = await content.check(ids);
      if (check.errors.length) return c.json({ code: 'CHECKS_FAILED', errors: check.errors }, 422);
      const result = await releases.publishMany(ids, c.get('viewer').id, parsed.data.note);
      if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409);
      return c.json({ ...result, warnings: check.warnings }, 202);
    });

    // ---- Publish at… (#150): the dialog's checks, then a schedule instead of a Publish now ----
    const schedules = opts.schedules;
    if (schedules) {
      const scheduleBody = withBody.extend({ at: z.iso.datetime({ offset: true }) });
      app.post('/content/items/:id/schedule', async (c) => {
        if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
        const id = idOf(c.req.param('id'));
        const parsed = scheduleBody.safeParse(await c.req.json().catch(() => null));
        if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        const others = (parsed.data.with ?? []).filter((x) => x !== id);
        const check = await content.check([id, ...others]);
        if (check.errors.length) return c.json({ code: 'CHECKS_FAILED', errors: check.errors }, 422);
        const result = await schedules.schedule(id, new Date(parsed.data.at), c.get('viewer').id, { note: parsed.data.note, with: others });
        if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : result === 'NOTHING_TO_PUBLISH' ? 409 : 400);
        return c.json({ ...result, warnings: check.warnings });
      });
      app.post('/content/items/:id/schedule/cancel', async (c) => {
        if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
        const id = idOf(c.req.param('id'));
        if (!id) return c.json({ code: 'BAD_REQUEST' }, 400);
        const error = await schedules.cancel(id);
        return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json({ ok: true });
      });
    }

    // ---- Search & links (#157): the site's own pages in search results ----
    const sitePagesAdmin = opts.sitePages;
    if (sitePagesAdmin) {
      app.use('/search/*', section('search'));
      app.get('/search/pages', async (c) => c.json({ pages: await sitePagesAdmin.list() }));
      const pageBody = z.object({ title: z.string().trim().max(200).nullable(), description: z.string().trim().max(500).nullable() });
      app.post('/search/pages/:page', async (c) => {
        const page = SITE_PAGES.find((p) => p === c.req.param('page'));
        const parsed = pageBody.safeParse(await c.req.json().catch(() => null));
        if (!page || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        return c.json(await sitePagesAdmin.save(page, parsed.data, c.get('viewer').id), 202);
      });
    }

    // ---- Redirects (#158): Editors see them; Admins add and remove them. Slug changes are content edits. ----
    const redirectsAdmin = opts.redirects;
    if (redirectsAdmin) {
      if (!sitePagesAdmin) app.use('/search/*', section('search'));
      const status = (code: string) => (code === 'NOT_FOUND' ? 404 : code === 'REQUIRED' || code === 'SLUG_TAKEN' || code === 'PUBLISHING' || code === 'NO_CHANGE' ? 409 : 400);
      app.get('/search/redirects', async (c) => c.json({ redirects: await redirectsAdmin.list() }));
      app.post('/search/redirects', async (c) => {
        if (!isAdmin(c)) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
        const parsed = z.object({ from: z.string().max(300), to: z.string().max(300), reason }).safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
        const result = await redirectsAdmin.add(parsed.data, c.get('viewer').id);
        return typeof result === 'string' ? c.json({ code: result }, status(result)) : c.json(result, 201);
      });
      app.post('/search/redirects/remove', async (c) => {
        if (!isAdmin(c)) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
        const parsed = z.object({ from: z.string().max(300) }).safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        const error = await redirectsAdmin.remove(parsed.data.from, c.get('viewer').id);
        return error ? c.json({ code: error }, status(error)) : c.json({ ok: true });
      });
      app.post('/content/items/:id/slug', async (c) => {
        if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
        const id = idOf(c.req.param('id'));
        const parsed = z.object({ slug: z.string().trim().max(60) }).safeParse(await c.req.json().catch(() => null));
        if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        const result = await redirectsAdmin.changeSlug(id, parsed.data.slug, c.get('viewer').id);
        return typeof result === 'string' ? c.json({ code: result }, status(result)) : c.json(result);
      });
    }

    // ---- Ask for review and comments (#151): Editors ask; every role that sees content comments ----
    const reviews = opts.reviews;
    if (reviews) {
      app.post('/content/items/:id/review', async (c) => {
        if (!editorOnly(c)) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
        const id = idOf(c.req.param('id'));
        const parsed = z.object({ message: z.string().max(MAX_COMMENT).nullable().optional() }).safeParse(await c.req.json().catch(() => null));
        if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        const result = await reviews.ask(id, c.get('viewer').id, parsed.data.message ?? null);
        return typeof result === 'string' ? c.json({ code: result }, result === 'NOT_FOUND' ? 404 : result === 'TOO_LONG' ? 400 : 409) : c.json(result);
      });
      app.get('/content/items/:id/comments', async (c) => {
        const id = idOf(c.req.param('id'));
        const thread = id ? await reviews.thread(id) : null;
        return thread ? c.json(thread) : c.json({ code: 'NOT_FOUND' }, 404);
      });
      app.post('/content/items/:id/comments', async (c) => {
        const id = idOf(c.req.param('id'));
        const parsed = z.object({ body: z.string().max(MAX_COMMENT + 100) }).safeParse(await c.req.json().catch(() => null));
        if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
        const result = await reviews.comment(id, c.get('viewer').id, parsed.data.body);
        return typeof result === 'string' ? c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 400) : c.json(result, 201);
      });
    }

    // ---- The search report (#160): Editors and Admins, like the rest of Search & links ----
    const gsc = opts.searchConsole;
    if (gsc) {
      app.use('/search/report', section('search'));
      app.use('/search/inspect', section('search'));
      app.get('/search/report', async (c) => {
        const days = [7, 28, 90].includes(Number(c.req.query('days'))) ? Number(c.req.query('days')) : 28;
        return c.json(await gsc.report(days));
      });
      const inspectBody = z.object({ url: z.string().url().max(2000).refine((u) => /^https:\/\/(www\.)?hwdojo\.com\//.test(u), 'Inspect a page on hwdojo.com') });
      app.get('/search/inspect', async (c) => {
        const parsed = inspectBody.safeParse({ url: c.req.query('url') });
        if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
        const result = await gsc.inspect(parsed.data.url, false);
        return typeof result === 'string' ? c.json({ code: result }, 404) : c.json(result);
      });
      // Asking Google spends quota: a POST, and refused once the day's cap is reached.
      app.post('/search/inspect', async (c) => {
        const parsed = inspectBody.safeParse(await c.req.json().catch(() => null));
        if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
        const result = await gsc.inspect(parsed.data.url, true);
        if (result === 'NOT_CONFIGURED' || result === 'NEVER') return c.json({ code: result }, 409);
        if (result === 'QUOTA') return c.json({ code: 'QUOTA' }, 429);
        if ('error' in result) return c.json({ code: 'GOOGLE_ERROR', message: result.error }, 502);
        return c.json(result);
      });
    }

    // ---- Broken links and missing pages (#159) ----
    const linkCheck = opts.linkCheck;
    const missingPages = opts.missingPages;
    if (linkCheck || missingPages) {
      if (!sitePagesAdmin && !redirectsAdmin) app.use('/search/*', section('search'));
      if (linkCheck) app.get('/search/broken-links', async (c) => c.json(await linkCheck.report()));
      if (missingPages) app.get('/search/missing-pages', async (c) => c.json({ pages: await missingPages(30) }));
    }

    // Free or paid (#152): Admin-only, with a reason.
    app.post('/content/items/:id/access', async (c) => {
      if (!isAdmin(c)) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
      const id = idOf(c.req.param('id'));
      const parsed = z.object({ access: z.enum(['free', 'paid']), reason }).safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error?.issues[0]?.message }, 400);
      const result = await releases.changeAccess(id, parsed.data.access, c.get('viewer').id, parsed.data.reason);
      if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : result === 'NOT_A_LAB' ? 400 : 409);
      return c.json(result, 202);
    });

    const stateBody = z.object({ reason });
    for (const [path, to] of [
      ['retire', 'retired'],
      ['restore', 'published'],
    ] as const) {
      app.post(`/content/items/:id/${path}`, async (c) => {
        if (!isAdmin(c)) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
        const id = idOf(c.req.param('id'));
        const parsed = stateBody.safeParse(await c.req.json().catch(() => null));
        if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error?.issues[0]?.message }, 400);
        const result = await releases.changeState(id, to, c.get('viewer').id, parsed.data.reason);
        if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409);
        return c.json(result, 202);
      });
    }

    app.get('/releases', async (c) => c.json({ releases: await releases.list() }));
    app.post('/releases/:id/rollback', async (c) => {
      if (!isAdmin(c)) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
      const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
      const id = idOf(c.req.param('id'));
      if (!parsed.success || !id) return c.json({ code: 'BAD_REQUEST', message: parsed.error?.issues[0]?.message }, 400);
      const error = await releases.requestRollback(id, c.get('viewer').id, parsed.data.reason);
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json({ ok: true }, 202);
    });
  }

  // ---- The Support inbox (#163): Admin-only ----
  const support = opts.support;
  if (support) {
    const supportId = (raw: string) => {
      const n = Number(raw);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };
    app.get('/support', async (c) => {
      const state = c.req.query('state') ?? 'new';
      return c.json({ messages: await support.list(state === 'all' || (STATES as readonly string[]).includes(state) ? (state as 'all') : 'new'), newCount: await support.newCount() });
    });
    app.get('/support/:id{[0-9]+}', async (c) => {
      const id = supportId(c.req.param('id'));
      const m = id ? await support.get(id) : null;
      return m ? c.json(m) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/support/:id{[0-9]+}/reply', async (c) => {
      const id = supportId(c.req.param('id'));
      const parsed = z.object({ body: z.string().max(12_000) }).safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const result = await support.reply(id, parsed.data.body, c.get('viewer').id);
      return typeof result === 'string' ? c.json({ code: result }, result === 'NOT_FOUND' ? 404 : result === 'SEND_FAILED' ? 502 : result === 'HW101_MESSAGE' ? 409 : 400) : c.json(result, 201);
    });
    app.post('/support/:id{[0-9]+}/state', async (c) => {
      const id = supportId(c.req.param('id'));
      const parsed = z.object({ state: z.enum(STATES) }).safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      return (await support.setState(id, parsed.data.state)) ? c.json({ code: 'NOT_FOUND' }, 404) : c.json({ ok: true });
    });
    app.post('/support/delete', async (c) => {
      const parsed = z.object({ ids: z.array(z.number().int().positive()).min(1).max(200), reason }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      return c.json({ deleted: await support.remove(parsed.data.ids, c.get('viewer').id, parsed.data.reason) });
    });
  }

  // ---- Campaigns (#171): Admin-only ----
  const campaignsSvc = opts.campaigns;
  if (campaignsSvc) {
    const cid = (raw: string) => {
      const n = Number(raw);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };
    const codes: Record<CampaignError, 400 | 404 | 409 | 502 | 503> = {
      NOT_FOUND: 404,
      NOT_EDITABLE: 409,
      NOT_ALLOWED_YET: 409,
      NOT_CONFIGURED: 503,
      EMPTY: 400,
      IN_THE_PAST: 400,
      NOT_STARTABLE: 409,
      NOT_SCHEDULED: 409,
      NOT_SENDING: 409,
      SEND_FAILED: 502,
    };
    const answer = <T>(c: Context<Env>, r: CampaignError | T) => (typeof r === 'string' ? c.json({ code: r }, codes[r as CampaignError]) : c.json(r ?? { ok: true }));
    app.get('/campaigns', async (c) => c.json({ campaigns: await campaignsSvc.list(), sendAllowed: campaignsSvc.sendAllowed() }));
    app.post('/campaigns', async (c) => {
      const parsed = z.object({ subject: z.string().trim().min(1).max(200) }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      return c.json({ id: await campaignsSvc.create(c.get('viewer').id, parsed.data.subject) }, 201);
    });
    app.post('/campaigns/count', async (c) => {
      const parsed = audienceSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      return c.json({ count: (await campaignsSvc.recipients(parsed.data)).length });
    });
    app.get('/campaigns/:id{[0-9]+}', async (c) => {
      const id = cid(c.req.param('id'));
      const got = id ? await campaignsSvc.get(id) : null;
      return got ? c.json(got) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.get('/campaigns/:id{[0-9]+}/render', async (c) => {
      const id = cid(c.req.param('id'));
      const got = id ? await campaignsSvc.render(id) : null;
      return got ? c.json(got) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/campaigns/:id{[0-9]+}', async (c) => {
      const id = cid(c.req.param('id'));
      const parsed = z
        .object({ subject: z.string().trim().min(1).max(200).optional(), preview: z.string().max(200).optional(), body: z.string().max(50_000).optional(), audience: audienceSchema.optional() })
        .strict()
        .safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      return answer(c, await campaignsSvc.update(id, parsed.data));
    });
    app.post('/campaigns/:id{[0-9]+}/test', async (c) => {
      const id = cid(c.req.param('id'));
      const me = await admin.account(c.get('viewer').id);
      if (!id || !me) return c.json({ code: 'NOT_FOUND' }, 404);
      return answer(c, await campaignsSvc.test(id, { id: c.get('viewer').id, email: me.email }));
    });
    app.post('/campaigns/:id{[0-9]+}/send', async (c) => {
      const id = cid(c.req.param('id'));
      return id ? answer(c, await campaignsSvc.sendNow(id, c.get('viewer').id)) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/campaigns/:id{[0-9]+}/schedule', async (c) => {
      const id = cid(c.req.param('id'));
      const parsed = z.object({ at: z.iso.datetime({ offset: true }) }).safeParse(await c.req.json().catch(() => null));
      if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      return answer(c, await campaignsSvc.schedule(id, new Date(parsed.data.at), c.get('viewer').id));
    });
    app.post('/campaigns/:id{[0-9]+}/cancel', async (c) => {
      const id = cid(c.req.param('id'));
      return id ? answer(c, await campaignsSvc.cancel(id, c.get('viewer').id)) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/campaigns/:id{[0-9]+}/stop', async (c) => {
      const id = cid(c.req.param('id'));
      return id ? answer(c, await campaignsSvc.stop(id, c.get('viewer').id)) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/campaigns/:id{[0-9]+}/delete', async (c) => {
      const id = cid(c.req.param('id'));
      return id ? answer(c, await campaignsSvc.remove(id)) : c.json({ code: 'NOT_FOUND' }, 404);
    });
  }

  // ---- Payments (#167): Admin-only ----
  const payments = opts.payments;
  if (payments) {
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
    const filters = z.object({
      currency: z.enum(['INR', 'USD']).optional(),
      status: z.enum(['pending', 'paid', 'refunded', 'active', 'revoked']).optional(),
      source: z.enum(['purchase', 'grant']).optional(),
      from: date.optional(),
      to: date.optional(),
    });
    app.get('/payments', async (c) => {
      const parsed = filters.safeParse(Object.fromEntries(Object.entries(c.req.query()).filter(([, v]) => v !== '')));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      return c.json({ rows: await payments.list(parsed.data), totals: await payments.totals({ from: parsed.data.from, to: parsed.data.to }) });
    });
    app.get('/payments/stuck', async (c) => c.json({ purchases: await payments.stuck() }));
    app.post('/payments/export', async (c) => {
      const parsed = z.object({ from: date, to: date, emails: z.boolean(), reason }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || parsed.data.from > parsed.data.to) return c.json({ code: 'BAD_REQUEST', message: parsed.success ? 'The range must start before it ends' : parsed.error.issues[0]?.message }, 400);
      const csv = await payments.exportCsv({ ...parsed.data, actorId: c.get('viewer').id });
      return c.body(csv, 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="hwdojo-payments-${parsed.data.from}-to-${parsed.data.to}.csv"` });
    });
  }

  // ---- Refunds and Receipts (#168) ----
  const refunds = opts.refunds;
  if (refunds) {
    app.get('/payments/:id{pur_[A-Za-z0-9]+}', async (c) => {
      const d = await refunds.details(c.req.param('id'));
      return d ? c.json(d) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/payments/:id{pur_[A-Za-z0-9]+}/refund', async (c) => {
      // previousRequest: the earlier request the Admin was shown, when asking again on purpose.
      const parsed = z.object({ reason, previousRequest: z.number().int().positive().optional() }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      const result = await refunds.refund(c.req.param('id'), c.get('viewer').id, parsed.data.reason, parsed.data.previousRequest);
      return result === 'REQUESTED' ? c.json({ ok: true }, 202) : c.json({ code: result }, result === 'NOT_FOUND' ? 404 : result === 'NOT_CONFIRMED' ? 502 : 409);
    });
    app.post('/payments/:id{pur_[A-Za-z0-9]+}/receipt/resend', async (c) => {
      const error = await refunds.resendReceipt(c.req.param('id'));
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json({ ok: true });
    });
  }

  // ---- Email problems (#166), under Support ----
  const emailProblems = opts.emailProblems;
  if (emailProblems) {
    app.get('/support/email-problems', async (c) => c.json({ accounts: await emailProblems.list() }));
    app.post('/support/email-problems/:userId/allow', async (c) => {
      const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      const error = await emailProblems.allow(c.req.param('userId'), c.get('viewer').id, parsed.data.reason);
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json({ ok: true });
    });
  }

  // ---- Settings (#164): Admin-only ----
  const settings = opts.settings;
  if (settings) {
    app.get('/settings', async (c) => c.json({ pricing: await settings.pricing.get(), notice: await settings.notice.get(), server: settings.server() }));
    app.post('/settings/notice', async (c) => {
      const parsed = z.object({ text: z.string().max(400), startsAt: z.iso.datetime().nullable(), endsAt: z.iso.datetime().nullable(), reason }).safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      const { reason: why, ...notice } = parsed.data;
      const result = await settings.notice.set(notice, { actorId: c.get('viewer').id, reason: why });
      return typeof result === 'string' ? c.json({ code: result }, result === 'PUBLISHING' || result === 'NO_CHANGE' ? 409 : 400) : c.json(result, 202);
    });
    const money = z.number().int().positive().max(100_000_000);
    const pricingBody = z.object({
      placeholder: z.boolean(),
      checkoutOpen: z.boolean(),
      plans: z.array(z.object({ id: z.string().max(20), months: z.number().int().positive(), prices: z.object({ INR: money, USD: money }) })).min(1).max(6),
      reason,
      at: z.iso.datetime().nullable().optional(),
    });
    app.post('/settings/pricing', async (c) => {
      const parsed = pricingBody.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
      const { reason: why, at, ...next } = parsed.data;
      const result = await settings.pricing.change(next, { actorId: c.get('viewer').id, reason: why, at: at ? new Date(at) : null });
      if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_SET_UP' ? 404 : result === 'BAD_PLANS' || result === 'NOT_IN_FUTURE' || result === 'TOO_FAR' ? 400 : 409);
      if ('errors' in result) return c.json({ code: 'CHECK_FAILED', errors: result.errors }, 409);
      return c.json(result, 202);
    });
  }

  return app;
}
