import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { sessions, users } from '../src/schema.ts';
import { Browser, hw101App, hw101Browser } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const root = '/api/community/magazine/2027-01/';
const hwdojoIssue = '/api/magazine/2027-01/issue.pdf';
const issue = { url: root + 'issue.pdf', name: 'Silicon-Breach-2027-01.pdf', type: 'application/pdf', data: '%PDF-1.7\n' + 'page'.repeat(50_000) };
let dir: string;
let n = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hw101-magazine-'));
  writeFileSync(join(dir, issue.name), issue.data);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function reader(enabled = 'true') {
  const { app, hwdojo } = await hw101App(database.current, { env: { HW101_JANUARY_2027_ENABLED: enabled, HW101_JANUARY_2027_DIR: dir } });
  const me = hw101Browser(app, '192.0.2.' + ++n);
  const handle = 'reader' + n;
  const email = handle + '@test.hwdojo.com';
  const signIn = () => me.signInWithCode(database.current, email);
  const join = async () => {
    const response = await me.fetch('/api/community/join', { method: 'POST', json: { handle, cocVersion: '2026-12-15', adult: true } });
    expect(response.status).toBe(201);
  };
  return { me, learner: new Browser(hwdojo, '198.51.100.' + n), email, handle, signIn, join, hwdojo };
}

async function denied(browser: Browser, url: string, status: number) {
  for (const method of ['GET', 'HEAD']) {
    const res = await browser.fetch(url, { method });
    expect(res.status).toBe(status);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.has('content-disposition')).toBe(false);
    expect(res.headers.get('content-type')).not.toBe(issue.type);
  }
}

async function downloadable(browser: Browser, url: string) {
  for (const method of ['HEAD', 'GET']) {
    const res = await browser.fetch(url, { method });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(res.headers.get('content-type')).toBe(issue.type);
    expect(res.headers.get('content-length')).toBe(String(Buffer.byteLength(issue.data)));
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${issue.name}"`);
    expect(await res.text()).toBe(method === 'HEAD' ? '' : issue.data);
  }
}

it('serves January to a free HWDOJO learner without joining HW101 and rechecks a revoked session', async () => {
  const { me, learner, email, signIn } = await reader();
  await denied(learner, hwdojoIssue, 401);
  await learner.signInWithCode(database.current, email);
  await downloadable(learner, hwdojoIssue);
  expect((await learner.fetch('/' + issue.name)).status).toBe(404);
  expect((await learner.fetch(issue.url)).status).toBe(404);
  await signIn();
  expect((await me.fetch(hwdojoIssue)).status).toBe(404);
  await denied(me, issue.url, 403);
  const oldCookies = new Map(learner.cookies);
  expect((await learner.fetch('/api/auth/sign-out', { method: 'POST', json: {} })).status).toBe(200);
  learner.cookies = oldCookies;
  await denied(learner, hwdojoIssue, 401);
});

it('requires HWDOJO Terms and a complete, active sign-in even for an HW101 Member', async () => {
  const { me, learner, signIn, join, email } = await reader();
  await signIn();
  await join();
  learner.cookies = new Map(me.cookies);
  await denied(learner, hwdojoIssue, 401);
  await learner.signInWithCode(database.current, email);
  await denied(learner, hwdojoIssue, 401);
  expect((await learner.fetch('/api/account/terms', { method: 'POST', json: { version: '2026-12-01' } })).status).toBe(200);
  await downloadable(learner, hwdojoIssue);
  const [user] = await database.current.db.select().from(users).where(eq(users.email, email));
  const userId = user!.id;
  await database.current.db.update(sessions).set({ mfaPending: true }).where(eq(sessions.userId, userId));
  await denied(learner, hwdojoIssue, 401);
  await database.current.db.update(sessions).set({ mfaPending: false }).where(eq(sessions.userId, userId));
  await database.current.db.update(users).set({ banned: true }).where(eq(users.id, userId));
  await denied(learner, hwdojoIssue, 403);
});

it('serves only the approved issue path on HWDOJO while the private file is available', async () => {
  const { learner, email } = await reader();
  await learner.signInWithCode(database.current, email);
  writeFileSync(join(dir, 'draft.pdf'), issue.data);
  await denied(learner, '/api/magazine/2027-01/draft.pdf', 404);
  await denied(learner, '/api/magazine/2027-02/issue.pdf', 404);
  expect((await learner.fetch(hwdojoIssue, { method: 'POST' })).status).toBe(404);
  unlinkSync(join(dir, issue.name));
  await denied(learner, hwdojoIssue, 404);
  symlinkSync('draft.pdf', join(dir, issue.name));
  await denied(learner, hwdojoIssue, 404);
});

it('checks membership for each GET and HEAD, including after leaving with the same Account', async () => {
  const { me, signIn, join, handle } = await reader();
  await denied(me, issue.url, 401);
  await signIn();
  await denied(me, issue.url, 403);
  await join();
  expect((await me.fetch(issue.url, { method: 'HEAD' })).status).toBe(200);
  expect((await me.fetch('/api/community/leave', { method: 'POST', json: { handle } })).status).toBe(200);
  await denied(me, issue.url, 403);
});

it('refuses a pending second step and a disabled Account even with a Member row', async () => {
  const { me, signIn, join, email } = await reader();
  await signIn();
  await join();
  const [user] = await database.current.db.select().from(users).where(eq(users.email, email));
  const userId = user!.id;
  await database.current.db.update(sessions).set({ mfaPending: true }).where(eq(sessions.userId, userId));
  expect((await me.fetch(issue.url)).status).toBe(401);
  await database.current.db.update(sessions).set({ mfaPending: false }).where(eq(sessions.userId, userId));
  await database.current.db.update(users).set({ banned: true }).where(eq(users.id, userId));
  expect((await me.fetch(issue.url)).status).toBe(403);
});

it('keeps the community route on HW101 only, with HEAD outside the write limit', async () => {
  const { me, signIn, join, hwdojo } = await reader();
  await signIn();
  await join();
  await downloadable(me, issue.url);
  expect((await hwdojo.request(issue.url)).status).toBe(404);
  expect((await me.fetch('/' + issue.name)).status).toBe(404);
  for (let i = 0; i < 20; i++) expect((await me.fetch(issue.url, { method: 'HEAD' })).status).toBe(200);
});

it('withholds the download while the PDF is missing', async () => {
  const { me, signIn, join: joinCommunity } = await reader();
  await signIn();
  await joinCommunity();
  unlinkSync(join(dir, issue.name));
  expect((await me.fetch(issue.url)).status).toBe(404);
});

it('refuses extra files, symbolic links, invalid formats and other issues', async () => {
  const { me, signIn, join: joinCommunity } = await reader();
  await signIn();
  await joinCommunity();
  writeFileSync(join(dir, 'draft.pdf'), issue.data);
  for (const path of [root + 'reader-kit.zip', root + 'draft.pdf', root + issue.name, root + 'sub%2Fdraft.pdf', root.replace('01', '02') + 'issue.pdf']) {
    expect((await me.fetch(path)).status).toBe(404);
  }
  writeFileSync(join(dir, issue.name), 'invalid');
  expect((await me.fetch(issue.url)).status).toBe(404);
  unlinkSync(join(dir, issue.name));
  symlinkSync('draft.pdf', join(dir, issue.name));
  expect((await me.fetch(issue.url)).status).toBe(404);
});

it('requires an explicit opt-in and a private directory outside both sites', async () => {
  const { me, learner, signIn, join: joinCommunity } = await reader('false');
  await denied(learner, hwdojoIssue, 404);
  expect((await me.fetch(issue.url)).status).toBe(404);
  await signIn();
  await joinCommunity();
  expect((await me.fetch(issue.url)).status).toBe(404);
  const env = { DATABASE_URL: 'postgres://unused', HW101_JANUARY_2027_DIR: dir };
  expect(loadConfig(env).hw101.january2027Dir).toBeUndefined();
  const enabled = { ...env, HW101_JANUARY_2027_ENABLED: 'true' };
  expect(loadConfig({ ...enabled, HW101_JANUARY_2027_DIR: '' }).hw101.january2027Dir).toBeUndefined();
  expect(() => loadConfig({ ...enabled, HW101_JANUARY_2027_DIR: 'public' })).toThrow('absolute path');
  expect(loadConfig(enabled).hw101.january2027Dir).toBeDefined();
  unlinkSync(join(dir, issue.name));
  expect(loadConfig(enabled).hw101.january2027Dir).toBeUndefined();
  for (const key of ['STATIC_DIR', 'HW101_STATIC_DIR']) expect(() => loadConfig({ ...enabled, [key]: tmpdir() })).toThrow('outside both');
});
