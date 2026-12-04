import { expect, test } from '@playwright/test';
import { giveRole, makeAdmin, needsDatabase, signIn, sinkEmail } from './helpers.ts';

// Ask for review and Reviewer comments (spec #139, ticket #151).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

test('an Editor asks for review; a Reviewer is emailed, finds it waiting, and comments without being able to edit', async ({ browser }) => {
  const adminPage = await (await browser.newContext()).newPage();
  const adminEmail = await signIn(adminPage, '/');
  makeAdmin(adminEmail);
  await signIn(adminPage, '/admin', adminEmail);
  const editorPage = await (await browser.newContext()).newPage();
  const editorEmail = await signIn(editorPage, '/');
  const reviewerPage = await (await browser.newContext()).newPage();
  const reviewerEmail = await signIn(reviewerPage, '/');
  await giveRole(adminPage, editorEmail, 'editor');
  await giveRole(adminPage, reviewerEmail, 'reviewer');
  await signIn(editorPage, '/admin', editorEmail);
  await signIn(reviewerPage, '/admin', reviewerEmail);
  const origin = new URL(editorPage.url()).origin;

  // A fresh Draft of the Editor's own.
  const title = `Review me ${Date.now().toString(36)}`;
  const created = await editorPage.request.post('/api/admin/content/items', { data: { kind: 'lesson', title, pathSlug: 'fixture-glitching' }, headers: { origin } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()) as { id: number };

  await editorPage.goto(`/admin/content/edit?id=${id}`);
  await expect(editorPage.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  await editorPage.getByRole('button', { name: 'Ask for review' }).click();
  const dialog = editorPage.getByRole('dialog', { name: 'Ask for review' });
  await expect(dialog.getByText('You can still Publish at any time.', { exact: false })).toBeVisible();
  await dialog.getByLabel('Note for reviewers (optional)').fill('Is the intro clear?');
  await dialog.getByRole('button', { name: 'Ask for review' }).click();
  await expect(dialog).toBeHidden();
  await expect(editorPage.locator('[data-save-status]')).toHaveText(/^Review asked\. \d+ people were emailed\.$/);
  await expect(editorPage.locator('[data-chip]')).toHaveText('Draft · review asked');
  await expect(editorPage.getByRole('button', { name: 'Ask for review' })).toBeHidden();
  // Not a gate: Publish is still there.
  await expect(editorPage.getByRole('button', { name: 'Publish…' })).toBeVisible();
  const editorPanel = editorPage.getByRole('complementary', { name: 'Comments' });
  await expect(editorPanel.getByText('Is the intro clear?')).toBeVisible();

  // The Reviewer's email links straight to the editor.
  const mail = await sinkEmail(reviewerPage, reviewerEmail, 'review-asked');
  expect(mail.subject).toBe(`Review asked: ${title}`);
  expect(mail.text).toContain(`/admin/content/edit?id=${id}`);
  expect(mail.text).toContain('Is the intro clear?');

  // "Waiting for your review" on the Reviewer's Overview.
  await reviewerPage.goto('/admin');
  const waiting = reviewerPage.getByRole('region', { name: /^Waiting for your review/ });
  await waiting.getByRole('link', { name: title }).click();
  await expect(reviewerPage).toHaveURL(new RegExp(`/admin/content/edit\\?id=${id}$`));
  await expect(reviewerPage.getByText('You can read this page but not change it.')).toBeVisible();
  await expect(reviewerPage.locator('.hw-doc')).toHaveAttribute('contenteditable', 'false');
  await expect(reviewerPage.getByRole('button', { name: 'Publish…' })).toBeHidden();
  await expect(reviewerPage.getByRole('button', { name: 'Ask for review' })).toBeHidden();

  // The comments are open beside the page; the Reviewer adds one.
  const panel = reviewerPage.getByRole('complementary', { name: 'Comments' });
  await expect(panel.getByText('Is the intro clear?')).toBeVisible();
  await panel.getByRole('button', { name: 'Comment' }).click();
  await expect(panel.getByRole('alert')).toHaveText('Write a comment first.');
  await panel.getByLabel('Add a comment').fill('The second step needs a photo.');
  await panel.getByRole('button', { name: 'Comment' }).click();
  await expect(panel.getByText('The second step needs a photo.')).toBeVisible();
  await expect(panel.getByLabel('Add a comment')).toHaveValue('');
  await expect(reviewerPage.getByRole('button', { name: 'Comments (2)' })).toBeVisible();

  // The server refuses a Reviewer's edits, Publish and review requests whatever the page shows.
  for (const path of ['save', 'publish', 'review']) {
    const res = await reviewerPage.request.post(`/api/admin/content/items/${id}/${path}`, { data: { body: 'x' }, headers: { origin } });
    expect(res.status(), path).toBe(403);
  }

  // Answered: no longer waiting for this Reviewer. Still "Review asked" for Editors and Admins.
  await reviewerPage.goto('/admin');
  await expect(reviewerPage.getByText('Nothing needs you right now.').or(reviewerPage.getByRole('heading', { name: /^Waiting for your review/ }))).toBeVisible();
  await expect(reviewerPage.getByRole('link', { name: title })).toHaveCount(0);
  await adminPage.goto('/admin');
  await expect(adminPage.getByRole('region', { name: /^Review asked/ }).getByRole('link', { name: title })).toBeVisible();

  // The Editor sees the comment beside the page.
  await editorPage.reload();
  await editorPage.getByRole('button', { name: 'Comments (2)' }).click();
  await expect(editorPage.getByRole('complementary', { name: 'Comments' }).getByText('The second step needs a photo.')).toBeVisible();

  // Tidy up so other tests' Reviewers aren't left waiting on it.
  expect((await editorPage.request.post(`/api/admin/content/items/${id}/delete`, { data: {}, headers: { origin } })).ok()).toBe(true);
});
