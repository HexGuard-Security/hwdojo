import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, releaseContent, signIn } from './helpers.ts';

// Agent authoring API and CLI (spec #139, ticket #154).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

const dbEnv = () => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  url.pathname = `/${process.env.E2E_DB ?? 'hwdojo_e2e'}`;
  return { ...process.env, APP_ENV: 'test', DATABASE_URL: url.toString(), MAIL_TRANSPORT: 'sink' };
};

test('an agent pushes a Markdown file with the CLI and requests Publish; the admin shows it as Agent', async ({ page, baseURL }) => {
  const made = execFileSync('node', ['apps/server/src/authoring/token-cli.ts', 'create', '--name', 'e2e-bot', '--reason', 'End-to-end test'], { env: dbEnv() }).toString();
  const token = /hwa_[\w-]+/.exec(made)?.[0] ?? '';
  expect(token).not.toBe('');
  const env = { ...process.env, HWDOJO_URL: baseURL ?? '', HWDOJO_AGENT_TOKEN: token };

  const dir = mkdtempSync(join(tmpdir(), 'hwdojo-author-'));
  const title = `Agent guide ${Date.now().toString(36)}`;
  const file = join(dir, 'guide.md');
  writeFileSync(file, `---\ntitle: ${title}\nsummary: A short guide an agent wrote, to check the authoring round trip end to end.\n---\nWritten by the authoring CLI.\n`);
  const out = execFileSync('node', ['apps/server/src/authoring/author-cli.ts', 'push', file, '--new', 'article', '--publish', '--note', 'From the CLI'], { env }).toString();
  expect(out).toMatch(/Created Draft \d+ at \/articles\/agent-guide-/);
  expect(out).toMatch(/Publish requested: content Release \d+\./);
  const id = Number(/Created Draft (\d+)/.exec(out)![1]);
  releaseContent();

  // Without a token, nothing.
  expect((await page.request.get('/api/authoring/items')).status()).toBe(401);
  const list = execFileSync('node', ['apps/server/src/authoring/author-cli.ts', 'list'], { env }).toString();
  expect(list).toContain(title);

  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, `/admin/content/history?id=${id}`, email);
  await expect(page.getByText('Agent').first()).toBeVisible();
  await expect(page.getByText('From the CLI')).toBeVisible();

  execFileSync('node', ['apps/server/src/authoring/token-cli.ts', 'revoke', '--id', /Token (\d+)/.exec(made)![1]!, '--reason', 'Test done'], { env: dbEnv() });
  expect((await page.request.get('/api/authoring/items', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);
});
