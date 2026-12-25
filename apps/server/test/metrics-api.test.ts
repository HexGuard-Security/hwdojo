import { fixedClock } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentTokens } from '../src/authoring/tokens.ts';
import { MetricsReport } from '../src/metrics/report.ts';
import { metricsRoutes } from '../src/metrics/routes.ts';
import { dailyCounters, itemProgress, users } from '../src/schema.ts';
import { authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const NOW = new Date('2026-12-26T09:00:00Z');
const MANIFEST = { paths: [], labs: [{ slug: 'uart', title: 'UART', access: 'free', status: 'published', steps: [] }] } as never;

beforeEach(async () => {
  await database.current.db.execute(sql`truncate agent_tokens, daily_counters restart identity cascade`);
  await database.current.db.execute(sql`delete from users where id = 'learner-1'`);
});

async function setup() {
  const { db } = database.current;
  const clock = fixedClock(NOW);
  const tokens = new AgentTokens(db, clock);
  const app = metricsRoutes({ tokens, report: new MetricsReport(db, MANIFEST, clock), clock });
  const { id, token } = await tokens.create('operations', 'Totals for Operations', null, 'metrics');
  const get = (path = '/', t: string | null = token) => app.request(path, { headers: t ? { authorization: `Bearer ${t}` } : {} });
  return { db, tokens, id, token, get };
}

describe('the metrics API', { timeout: 60_000 }, () => {
  it('needs a live token made for metrics', async () => {
    const { tokens, id, get } = await setup();
    const authoring = await tokens.create('content-bot', 'Drafts', null);
    expect((await get('/', null)).status).toBe(401);
    expect((await get('/', 'hwa_not-a-real-token')).status).toBe(401);
    expect((await get('/', authoring.token)).status).toBe(401);
    expect((await get()).status).toBe(200);
    await tokens.revoke(id, 'No longer used', null);
    expect((await get()).status).toBe(401);
  });

  it('opens nothing else', async () => {
    const { token } = await setup();
    const { app } = await authApp(database.current);
    for (const [path, status] of [['/api/authoring/items', 401], ['/api/admin/metrics', 404], ['/api/account/me', 401]] as const)
      expect((await app.request(path, { headers: { authorization: `Bearer ${token}` } })).status, path).toBe(status);
  });

  it('gives totals for a known range, never a Learner', async () => {
    const { db, get } = await setup();
    await db.insert(users).values({ id: 'learner-1', name: 'Zelda Learner', email: 'zelda@example.org', createdAt: NOW, updatedAt: NOW });
    await db.insert(dailyCounters).values({ day: '2026-12-26', metric: 'bench_open', key: 'uart', count: 3 });
    // Two Items are still one Learner, and older progress is outside the range.
    const progress = (item: string, updatedAt = NOW) => ({ userId: 'learner-1', kind: 'lesson', path: 'start', item, state: 'in_progress', updatedAt });
    await db.insert(itemProgress).values([progress('one'), progress('two')]);
    const res = await get('/?days=7');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const text = await res.text();
    const body = JSON.parse(text) as { days: number; activeLearners: number; tables: { id: string; rows: (string | number)[][] }[] };
    expect(body.days).toBe(7);
    expect(body.activeLearners).toBe(1);
    await db.update(itemProgress).set({ updatedAt: new Date('2026-12-01T00:00:00Z') });
    expect(((await (await get('/?days=7')).json()) as { activeLearners: number }).activeLearners).toBe(0);
    expect(body.tables.find((t) => t.id === 'lab-health')?.rows[0]).toEqual(['UART', 'Free', 3, 0, 0, 0, 0]);
    expect(body.tables.find((t) => t.id === 'sign-ups')?.rows[0]).toEqual(['2026-12-26', 1]);
    expect(text).not.toMatch(/zelda|learner-1/i);
    expect((await get('/?days=8')).status).toBe(400);
  });
});
