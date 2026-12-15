import { expect, test, type Page } from '@playwright/test';
import { giveRole, makeAdmin, needsDatabase, signIn } from './helpers.ts';

// The admin shell and roles (spec #139, ticket #141).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Admin sections' });

test('each role sees only its sections in the sidebar, and pages outside them say so', async ({ browser }) => {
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
  // Roles come with a fresh session.
  await signIn(editorPage, '/admin', editorEmail);
  await signIn(reviewerPage, '/admin', reviewerEmail);

  // The Admin: every built section, grouped, with Overview current on /admin.
  await adminPage.goto('/admin');
  await expect(sidebar(adminPage).getByRole('link')).toHaveText(['Overview', 'Content', 'Search & links', 'Releases', 'Campaigns', 'Support', 'Community', 'Accounts', 'Payments', 'Settings']);
  await expect(sidebar(adminPage).getByText('People')).toBeVisible();
  await expect(sidebar(adminPage).getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page');
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Here’s what needs you' })).toBeVisible();
  await expect(adminPage.getByRole('heading', { name: 'This week' })).toBeVisible();

  // The Editor (with Releases) and the Reviewer: no Accounts, no "This week".
  for (const [page, links] of [
    [editorPage, ['Overview', 'Content', 'Search & links', 'Releases']],
    [reviewerPage, ['Overview', 'Content']],
  ] as const) {
    await page.goto('/admin');
    await expect(sidebar(page).getByRole('link')).toHaveText([...links]);
    await expect(sidebar(page).getByText('People')).toBeHidden();
    await expect(page.getByRole('heading', { name: 'This week' })).toBeHidden();
    // A Reviewer sees nothing but review requests (other tests may have asked for one); an Editor may
    // also see Search & links if anyone hit a missing page.
    if (page === reviewerPage) await expect(page.getByText('Nothing needs you right now.').or(page.getByRole('heading', { name: /^Waiting for your review/ }))).toBeVisible();

    await sidebar(page).getByRole('link', { name: 'Content' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Content' })).toBeVisible();
    await expect(sidebar(page).getByRole('link', { name: 'Content' })).toHaveAttribute('aria-current', 'page');

    // Typing an Admin-only address doesn't help.
    await page.goto('/admin/accounts');
    await expect(page.getByText('You need the Admin role to use this page.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Find an Account' })).toBeHidden();
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the sidebar becomes a row of section links above the page', async ({ page }) => {
    const email = await signIn(page, '/');
    makeAdmin(email);
    await signIn(page, '/admin', email);
    await page.goto('/admin');
    const nav = sidebar(page);
    await expect(nav.getByRole('link', { name: 'Accounts' })).toBeVisible();
    const navBox = (await nav.boundingBox())!;
    const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
    expect(navBox.y + navBox.height).toBeLessThanOrEqual(heading.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
