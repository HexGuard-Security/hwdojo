import { mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { january2027Directory } from '../src/community/magazine.ts';
import { loadConfig } from '../src/config.ts';
import { sessions, users } from '../src/schema.ts';
import { hw101App, hw101Browser } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const root = '/api/community/magazine/2027-01/';
const issue = { url: root + 'issue.pdf', name: 'Silicon-Breach-2027-01.pdf', type: 'application/pdf', data: '%PDF-1.7\n' + 'page'.repeat(50_000) };
const kit = { url: root + 'reader-kit.zip', name: 'Silicon-Breach-2027-01-Reader-Kit.zip', type: 'application/zip', data: 'PK\x03\x04kit' };
let dir: string;
let n = 0;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'hw101-magazine-'));
  for (const file of [issue, kit]) writeFileSync(join(dir, file.name), file.data);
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
  return { me, email, handle, signIn, join, hwdojo };
}

it('checks membership for each GET and HEAD, including after leaving with the same Account', async () => {
  const { me, signIn, join, handle } = await reader();
  async function denied(status: number) {
    for (const file of [issue, kit]) {
      for (const method of ['GET', 'HEAD']) {
        const res = await me.fetch(file.url, { method });
        expect(res.status).toBe(status);
        expect(res.headers.get('cache-control')).toBe('private, no-store');
        expect(res.headers.has('content-disposition')).toBe(false);
      }
    }
  }
  await denied(401);
  await signIn();
  await denied(403);
  await join();
  expect((await me.fetch(issue.url, { method: 'HEAD' })).status).toBe(200);
  expect((await me.fetch('/api/community/leave', { method: 'POST', json: { handle } })).status).toBe(200);
  await denied(403);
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
  expect((await me.fetch(kit.url)).status).toBe(403);
});

it('streams both attachments to a free Member on HW101 only, with HEAD outside the write limit', async () => {
  const { me, signIn, join, hwdojo } = await reader();
  await signIn();
  await join();
  for (const file of [issue, kit]) {
    for (const method of ['HEAD', 'GET']) {
      const res = await me.fetch(file.url, { method });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('content-type')).toBe(file.type);
      expect(res.headers.get('content-length')).toBe(String(Buffer.byteLength(file.data)));
      expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${file.name}"`);
      expect(await res.text()).toBe(method === 'HEAD' ? '' : file.data);
    }
    expect((await hwdojo.request(file.url)).status).toBe(404);
    expect((await me.fetch('/' + file.name)).status).toBe(404);
  }
  for (let i = 0; i < 20; i++) expect((await me.fetch(kit.url, { method: 'HEAD' })).status).toBe(200);
});

it.each([issue.name, kit.name])('withholds both downloads while %s is missing', async (name) => {
  const { me, signIn, join: joinCommunity } = await reader();
  await signIn();
  await joinCommunity();
  unlinkSync(join(dir, name));
  for (const file of [issue, kit]) expect((await me.fetch(file.url)).status).toBe(404);
});

it('refuses extra files, symbolic links, invalid formats and other issues', async () => {
  const { me, signIn, join: joinCommunity } = await reader();
  await signIn();
  await joinCommunity();
  writeFileSync(join(dir, 'draft.pdf'), issue.data);
  for (const path of [root + 'draft.pdf', root + issue.name, root + 'sub%2Fdraft.pdf', root.replace('01', '02') + 'issue.pdf']) {
    expect((await me.fetch(path)).status).toBe(404);
  }
  writeFileSync(join(dir, issue.name), 'invalid');
  expect((await me.fetch(kit.url)).status).toBe(404);
  unlinkSync(join(dir, issue.name));
  symlinkSync('draft.pdf', join(dir, issue.name));
  expect((await me.fetch(issue.url)).status).toBe(404);
});

it('requires an explicit opt-in and a private directory outside both sites', async () => {
  const { me, signIn, join } = await reader('false');
  expect((await me.fetch(issue.url)).status).toBe(404);
  await signIn();
  await join();
  expect((await me.fetch(issue.url)).status).toBe(404);
  const env = { DATABASE_URL: 'postgres://unused', HW101_JANUARY_2027_DIR: dir };
  expect(loadConfig(env).hw101.january2027Dir).toBeUndefined();
  const enabled = { ...env, HW101_JANUARY_2027_ENABLED: 'true' };
  expect(loadConfig({ ...enabled, HW101_JANUARY_2027_DIR: '' }).hw101.january2027Dir).toBeUndefined();
  expect(() => loadConfig({ ...enabled, HW101_JANUARY_2027_DIR: 'public' })).toThrow('absolute path');
  for (const key of ['STATIC_DIR', 'HW101_STATIC_DIR']) expect(() => loadConfig({ ...enabled, [key]: tmpdir() })).toThrow('outside both');
});

it('recognises an installed issue only after publication in production, with a manual off switch', () => {
  const prod = { APP_ENV: 'production' };
  expect(january2027Directory(prod, [], dir)).toBeUndefined();
  writeFileSync(join(dir, 'PUBLISHED'), '');
  expect(january2027Directory(prod, [], dir)).toBeDefined();
  expect(january2027Directory(prod, [], dir)).toBe(january2027Directory({ HW101_JANUARY_2027_ENABLED: 'true', HW101_JANUARY_2027_DIR: dir }, []));
  expect(january2027Directory({ APP_ENV: 'test' }, [], dir)).toBeUndefined();
  expect(january2027Directory({ ...prod, HW101_JANUARY_2027_ENABLED: 'false' }, [], dir)).toBeUndefined();
  expect(january2027Directory({ ...prod, HW101_JANUARY_2027_DIR: dir }, [], dir)).toBeUndefined();
  expect(() => january2027Directory(prod, [tmpdir()], dir)).toThrow('outside both');
  unlinkSync(join(dir, kit.name));
  expect(january2027Directory(prod, [], dir)).toBeUndefined();
});
