import type { Clock } from '@hwdojo/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { type MetricsReport, RANGES, type Range, toCsv } from '../metrics/report.ts';
import { canEditContent, canUse, isStaff, sectionsFor, type SectionId } from '@hwdojo/shared/admin-access';
import type { Releases } from '../content/releases.ts';
import type { MiddlewareHandler } from 'hono';
import { ROLES, parseRoles } from './roles.ts';
import type { Admin, AdminError } from './service.ts';

export const RECENT_SIGN_IN_MS = 12 * 60 * 60 * 1000;

type Viewer = { id: string; role: string | null; sessionCreatedAt: Date };
type Env = { Variables: { viewer: Viewer } };

const reason = z.string().trim().min(3, 'A reason is required').max(500);
const errorStatus: Record<AdminError, 400 | 404 | 409> = { NOT_FOUND: 404, SELF_DISABLE: 409, SELF_DEMOTE: 409, LAST_ADMIN: 409, NO_CHANGE: 409, NOT_REVOCABLE: 409 };

/**
 * /api/admin: behind Cloudflare Access (outside this server), a sign-in within about 12 hours,
 * and a role (Admin, Editor or Reviewer) on every request. Each route then checks that the
 * viewer's roles may use its section (spec #139, ticket #141): Accounts, sharing, the audit log
 * and metrics are Admin-only; content state is for every role.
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
  },
) {
  const app = new Hono<Env>();

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    const viewer = await opts.viewerOf(c.req.raw);
    if (!viewer) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    if (opts.clock.now().getTime() - viewer.sessionCreatedAt.getTime() > RECENT_SIGN_IN_MS) {
      return c.json({ code: 'RECENT_SIGN_IN_REQUIRED' }, 401);
    }
    if (!isStaff(parseRoles(viewer.role))) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
    c.set('viewer', viewer);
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
  app.use('/metrics', section('metrics'));
  app.use('/metrics/*', section('metrics'));
  app.use('/content', section('content'));
  app.use('/content/*', section('content'));
  app.use('/releases', section('releases'));
  app.use('/releases/*', section('releases'));

  app.get('/me', (c) => {
    const roles = parseRoles(c.get('viewer').role);
    return c.json({ id: c.get('viewer').id, roles, sections: sectionsFor(roles) });
  });

  app.get('/accounts', async (c) => {
    const q = (c.req.query('email') ?? '').trim();
    if (q.length < 2) return c.json({ accounts: [] });
    return c.json({ accounts: await admin.search(q.slice(0, 200)) });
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

  // ---- Content Releases and Publish (spec #139, ticket #143) ----
  const releases = opts.releases;
  if (releases) {
    const publishBody = z.object({ note: z.string().trim().max(500).optional() });
    app.get('/content/items', async (c) => c.json({ items: await releases.items() }));
    app.post('/content/items/:id/publish', async (c) => {
      if (!canEditContent(parseRoles(c.get('viewer').role))) return c.json({ code: 'EDITOR_REQUIRED' }, 403);
      const id = Number(c.req.param('id'));
      const parsed = publishBody.safeParse(await c.req.json().catch(() => ({})));
      if (!Number.isSafeInteger(id) || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const result = await releases.publish(id, c.get('viewer').id, parsed.data.note);
      if (typeof result === 'string') return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409);
      return c.json(result, 202);
    });
    app.get('/releases', async (c) => c.json({ releases: await releases.list() }));
    app.post('/releases/:id/rollback', async (c) => {
      if (!parseRoles(c.get('viewer').role).includes('admin')) return c.json({ code: 'ADMIN_REQUIRED' }, 403);
      const parsed = z.object({ reason }).safeParse(await c.req.json().catch(() => null));
      const id = Number(c.req.param('id'));
      if (!parsed.success || !Number.isSafeInteger(id)) return c.json({ code: 'BAD_REQUEST', message: parsed.error?.issues[0]?.message }, 400);
      const error = await releases.requestRollback(id, c.get('viewer').id, parsed.data.reason);
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json({ ok: true }, 202);
    });
  }

  return app;
}
