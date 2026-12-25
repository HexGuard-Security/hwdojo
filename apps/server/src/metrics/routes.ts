import type { Clock } from '@hwdojo/shared';
import { Hono } from 'hono';
import type { AgentTokens } from '../authoring/tokens.ts';
import { type MetricsReport, RANGES, type Range } from './report.ts';

/**
 * GET /api/metrics?days=7|30|90: the tables on /admin/metrics, for the founder's own tools. A bearer
 * token made for metrics opens this route and nothing else. The tables are totals: no row names or
 * identifies a Learner.
 */
export function metricsRoutes(opts: { tokens: AgentTokens; report: Pick<MetricsReport, 'tables' | 'activeLearners'>; clock: Clock }) {
  const app = new Hono();
  app.get('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    if (!token || !(await opts.tokens.verify(token, 'metrics'))) return c.json({ code: 'METRICS_TOKEN_REQUIRED' }, 401, { 'WWW-Authenticate': 'Bearer realm="hwdojo-metrics"' });
    const days = Number(c.req.query('days') ?? 30);
    if (!(RANGES as readonly number[]).includes(days)) return c.json({ code: 'BAD_REQUEST' }, 400);
    return c.json({ days, generatedAt: opts.clock.now().toISOString(), activeLearners: await opts.report.activeLearners(days as Range), tables: await opts.report.tables(days as Range) });
  });
  return app;
}
