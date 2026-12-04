import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// Checkpoint editing (spec #139, ticket #147).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

interface Q {
  id: string;
  kind: string;
  prompt: string;
  options?: { id: string; text: string }[];
  answer?: string | string[];
  accepted?: string[];
  explanation: string;
}

test('questions of every kind are added, edited, reordered and removed; answers stay out of the page; Publish accepts it', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const id = await page.evaluate(async () => ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string }[] }).items.find((i) => i.slug === 'legal-and-ethics')!.id);
  await page.goto(`/admin/content/edit?id=${id}`);
  const section = page.getByRole('region', { name: 'Checkpoint' });
  const questions = section.locator('.cp-question');
  await expect(questions).toHaveCount(4);
  const checkpoint = async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { checkpoint: { questions: Q[] } }).checkpoint.questions;
  const originalIds = (await checkpoint()).map((q) => q.id);

  // A short-answer question.
  await section.getByRole('button', { name: 'Add a question' }).click();
  const q5 = questions.nth(4);
  await q5.getByLabel('Answered by', { exact: true }).selectOption({ label: 'Typing a short answer' });
  await q5.getByLabel('Question', { exact: true }).fill('What does GND stand for?');
  await q5.getByLabel('Accepted answer 1', { exact: true }).fill('ground');
  await q5.getByRole('button', { name: 'Add an accepted answer' }).click();
  await expect(q5.getByLabel('Accepted answer 2', { exact: true })).toBeFocused();
  await page.keyboard.type('earth');
  await q5.getByLabel('Explanation', { exact: true }).fill('SECRET-EXPLANATION: ground is the 0 V reference.');

  // A several-answers question, with an option added and reordered.
  await section.getByRole('button', { name: 'Add a question' }).click();
  const q6 = questions.nth(5);
  await q6.getByLabel('Answered by', { exact: true }).selectOption({ label: 'Choosing every right option' });
  await q6.getByLabel('Question', { exact: true }).fill('Which settings measure a rail safely?');
  await q6.getByLabel('Option 1', { exact: true }).fill('DC volts');
  await q6.getByLabel('Option 2', { exact: true }).fill('Red lead in VΩ');
  await q6.getByRole('button', { name: 'Add an option' }).click();
  await page.keyboard.type('10A jack');
  await q6.getByLabel('Option 1 is right', { exact: true }).check();
  await q6.getByLabel('Option 2 is right', { exact: true }).check();
  await q6.getByRole('button', { name: 'Move option 3 up' }).click();
  await expect(q6.getByLabel('Option 2', { exact: true })).toHaveValue('10A jack');
  await q6.getByLabel('Explanation', { exact: true }).fill('Both keep the meter in voltage mode.');

  // Reorder: the new question moves above the short one.
  await q6.getByRole('button', { name: 'Move question 6 up' }).click();
  await expect(questions.nth(4).getByLabel('Question', { exact: true })).toHaveValue('Which settings measure a rail safely?');

  // Remove question 1, Undo, then remove it for good.
  await questions.nth(0).getByRole('button', { name: 'Remove question 1' }).click();
  await expect(questions).toHaveCount(5);
  await page.locator('[data-toast]').getByRole('button', { name: 'Undo' }).click();
  await expect(questions).toHaveCount(6);
  await questions.nth(0).getByRole('button', { name: 'Remove question 1' }).click();
  await expect(questions).toHaveCount(5);

  // Saved as structured data with the working Revision; untouched questions keep their ids.
  await expect.poll(async () => (await checkpoint()).length, { timeout: 15_000 }).toBe(5);
  const saved = await checkpoint();
  expect(saved.map((q) => q.id).slice(0, 3)).toEqual(originalIds.slice(1));
  expect(saved[3]).toMatchObject({ kind: 'multiple', prompt: 'Which settings measure a rail safely?', options: [{ text: 'DC volts' }, { text: '10A jack' }, { text: 'Red lead in VΩ' }] });
  expect(saved[3]!.answer).toEqual([saved[3]!.options![0]!.id, saved[3]!.options![2]!.id]);
  expect(saved[4]).toMatchObject({ kind: 'short', accepted: ['ground', 'earth'], explanation: 'SECRET-EXPLANATION: ground is the 0 V reference.' });

  // The page as Publish would build it shows the questions, never the answers or explanations.
  const html = await (await page.request.get(`/api/admin/content/items/${id}/preview`)).text();
  expect(html).toContain('What does GND stand for?');
  expect(html).not.toContain('SECRET-EXPLANATION');
  expect(html).not.toContain('earth');

  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: /^Publish/ });
  await expect(dialog.locator('[data-publish-checking]')).toBeHidden({ timeout: 60_000 });
  await expect(dialog.getByText('Publish is blocked until these are fixed:')).toBeHidden();
  await dialog.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.locator('[data-chip]')).toHaveText('Publishing…');
});

test('an unfinished question is refused at Publish, named the way the writer sees it', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const id = await page.evaluate(async () => ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string }[] }).items.find((i) => i.slug === 'jtag-and-swd')!.id);
  await page.goto(`/admin/content/edit?id=${id}`);
  const section = page.getByRole('region', { name: 'Checkpoint' });
  await section.getByRole('button', { name: 'Add a question' }).click();
  const count = await section.locator('.cp-question').count();
  await section.locator('.cp-question').last().getByLabel('Question', { exact: true }).fill('Half written?');
  await expect.poll(async () => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { checkpoint: { questions: unknown[] } }).checkpoint.questions.length, { timeout: 15_000 }).toBe(count);
  await page.getByRole('button', { name: 'Publish…' }).click();
  const dialog = page.getByRole('dialog', { name: /^Publish/ });
  await expect(dialog.getByText('Publish is blocked until these are fixed:')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText(new RegExp(`^Checkpoint question ${count}, `)).first()).toBeVisible();
});
