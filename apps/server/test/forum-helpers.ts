import { eq } from 'drizzle-orm';
import type { Database } from '../src/db.ts';
import { users } from '../src/schema.ts';
import { type Browser, hw101App, hw101Browser } from './auth-harness.ts';

let n = 0;

/** Both sites, and a way to make signed-in HW101 Members on hw101.me (plan 3a's tests). */
export async function forumSetup(database: Database, opts: Parameters<typeof hw101App>[1] = {}) {
  const ctx = await hw101App(database, opts);
  const person = async (opts: { join?: boolean } = {}) => {
    const i = (n += 1);
    const email = `forum${i}-${Date.now()}@test.hwdojo.com`;
    const browser = hw101Browser(ctx.app, `198.51.100.${(i % 220) + 20}`);
    await browser.signInWithCode(database, email);
    const handle = `m${i}x${Date.now() % 100000}`;
    if (opts.join !== false) {
      const res = await browser.fetch('/api/community/join', { method: 'POST', headers: { 'x-turnstile-token': 'ok' }, json: { handle, cocVersion: '2026-12-15', adult: true } });
      if (res.status !== 201) throw new Error(`join failed ${res.status} ${await res.text()}`);
    }
    const [row] = await database.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return { browser, email, handle, id: row!.id };
  };
  /** Moves the shared clock on (fixed clock): past the gap between posts, or a day. */
  const later = (ms: number) => ctx.clock.advance(ms);
  return { ...ctx, person, later };
}

export const post = (b: Browser, path: string, json: unknown) => b.fetch(`/api/community/forum${path}`, { method: 'POST', json });
export const patch = (b: Browser, path: string, json: unknown) => b.fetch(`/api/community/forum${path}`, { method: 'PATCH', json });
export const del = (b: Browser, path: string) => b.fetch(`/api/community/forum${path}`, { method: 'DELETE' });

/** A Member past the new-member limits: 3 visible posts and a day in. */
export async function regular(ctx: Awaited<ReturnType<typeof forumSetup>>) {
  const m = await ctx.person();
  const t = (await (await post(m.browser, '/threads', thread())).json()) as { threadId: number };
  for (let i = 0; i < 2; i += 1) {
    ctx.later(GAP);
    await post(m.browser, `/threads/${t.threadId}/posts`, { body: `Reply ${i}` });
  }
  ctx.later(DAY);
  return { ...m, threadId: t.threadId };
}

export const GAP = 21_000;
export const DAY = 24 * 60 * 60 * 1000;
export const thread = (title = 'How do I find UART on this board?', body = 'Three pads near the SoC. Which is TX?', category = 'help') => ({ category, title, body });
