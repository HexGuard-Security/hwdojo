import { expect, test, type Page } from '@playwright/test';
import { makeAdmin, needsDatabase, releaseContent, signIn } from './helpers.ts';

// Search & sharing fields (spec #139, ticket #157).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

type Fields = { searchTitle: string | null; searchDescription: string | null; hideFromSearch: boolean | null };
const fieldsOf = async (page: Page, id: number) => ((await (await page.request.get(`/api/admin/content/items/${id}`)).json()) as { fields: Fields }).fields;

test('the Search & sharing panel edits the Google result in place, beside the page, and the preview shows it', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const id = await page.evaluate(async () => ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string }[] }).items.find((i) => i.slug === 'soldering-optional')!.id);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/content/edit?id=${id}`);
  await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');
  const toggle = page.getByRole('button', { name: 'Search & sharing' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const panel = page.getByRole('complementary', { name: 'Search & sharing' });
  await expect(panel).toBeVisible();

  // Empty fields show the defaults, faded: the page's title and summary.
  const title = panel.getByLabel('Search title');
  const description = panel.getByLabel('Search description');
  await expect(title).toHaveValue('');
  await expect(title).toHaveAttribute('placeholder', /^Soldering \(optional\) · .+ · hwdojo$/);
  await expect(description).toHaveAttribute('placeholder', 'Fixture Lesson.');
  await expect(panel.getByText(/^Description: 15 characters\. Under about 50/)).toBeVisible();

  // Too long: a live warning. Then a good title and description.
  await title.fill('Soldering for hardware hackers, from tinning a tip to reworking surface-mount parts');
  await expect(panel.getByText(/^Title: \d+ characters\. Google shows about 60, so it will be cut off\.$/)).toBeVisible();
  await title.fill('Soldering, if you want to');
  await expect(panel.getByText('Title: 25 of about 60 characters.')).toBeVisible();
  await description.fill('Tin a tip, join two wires and fix a cold joint: the soldering this Path can use.');
  await expect(panel.locator('[data-share-title]')).toHaveText('Soldering, if you want to');
  await panel.getByRole('switch', { name: 'Hide from search engines' }).check();
  await expect.poll(() => fieldsOf(page, id), { timeout: 15_000 }).toEqual(expect.objectContaining({ searchTitle: 'Soldering, if you want to', hideFromSearch: true }));

  // Beside the page: Preview and Publish stay uncovered and usable (Publish shows once there are changes).
  const box = (await panel.boundingBox())!;
  for (const name of ['Preview', 'Publish…']) {
    const control = page.getByRole(name === 'Preview' ? 'link' : 'button', { name, exact: true });
    await expect(control).toBeInViewport();
    const b = (await control.boundingBox())!;
    expect(b.y + b.height <= box.y || b.x + b.width <= box.x).toBe(true);
  }

  // The Exact preview's search result is the page's own <title> and description: the overrides.
  await page.getByRole('link', { name: 'Preview', exact: true }).click();
  await expect(page.locator('[data-heading]')).toHaveText('Preview: Soldering (optional)', { timeout: 60_000 });
  await page.getByRole('tab', { name: 'Search result' }).click();
  await expect(page.locator('[data-serp-title]')).toHaveText('Soldering, if you want to');
  await expect(page.locator('[data-serp-desc]')).toHaveText('Tin a tip, join two wires and fix a cold joint: the soldering this Path can use.');

  // Use defaults clears both; the switch goes off; the panel stays open next time.
  await page.goto(`/admin/content/edit?id=${id}`);
  await expect(panel).toBeVisible();
  await expect(title).toHaveValue('Soldering, if you want to');
  await panel.getByRole('button', { name: 'Use defaults' }).click();
  await expect(title).toHaveValue('');
  await expect(description).toHaveValue('');
  await panel.getByRole('switch', { name: 'Hide from search engines' }).uncheck();
  await expect.poll(() => fieldsOf(page, id), { timeout: 15_000 }).toEqual(expect.objectContaining({ searchTitle: null, searchDescription: null, hideFromSearch: null }));
});

test('Search & links edits the site pages’ results; Save goes out in a content Release', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin', email);
  await page.getByRole('link', { name: 'Search & links', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Search & links' })).toBeVisible();

  const labs = page.getByRole('region', { name: 'Labs' });
  const title = labs.getByLabel('Search title');
  await expect(title).toHaveAttribute('placeholder', 'Labs · hwdojo');
  await expect(labs.getByRole('button', { name: 'Save' })).toBeDisabled();
  await title.fill('Hardware hacking Labs in your browser · hwdojo');
  await labs.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-search-status]')).toHaveText('Saved. “Labs” changes on the site in the next content Release, within a couple of minutes.');
  await expect(labs.getByText(/^Last changed by /)).toBeVisible();

  await page.reload();
  await expect(title).toHaveValue('Hardware hacking Labs in your browser · hwdojo');
  // It waits in the pending content Release (joining one another change opened, if any).
  await page.goto('/admin/releases');
  await expect(page.locator('[data-releases]')).toContainText('Waiting for Publishes to settle');

  // Back to the default, and let the Releases go.
  await page.goto('/admin/search');
  await labs.getByRole('button', { name: 'Use defaults' }).click();
  await labs.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('[data-search-status]')).toContainText('Saved.');
  releaseContent();
});

// Redirects (spec #139, ticket #158).
test('Admins add redirects by hand: outside and dead targets refused, chains collapsed', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/search', email);
  const section = page.getByRole('region', { name: 'Redirects' }).first();
  await expect(page.locator('[data-redirects]')).toHaveAttribute('aria-busy', 'false');
  const add = async (from: string, to: string, why: string) => {
    await page.getByRole('button', { name: 'Add redirect…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a redirect' });
    await dialog.getByLabel('Old address').fill(from);
    await dialog.getByLabel('Goes to').fill(to);
    await dialog.getByLabel('Why').fill(why);
    await dialog.getByRole('button', { name: 'Add redirect' }).click();
    return dialog;
  };
  const stamp = Date.now().toString(36);

  const outside = await add(`/paths/e2e-${stamp}`, 'https://example.com/', 'Testing');
  await expect(outside.getByRole('alert')).toHaveText('Redirects go to pages on this site only.');
  await outside.getByLabel('Goes to').fill('/paths/nowhere-at-all');
  await outside.getByRole('button', { name: 'Add redirect' }).click();
  await expect(outside.getByRole('alert')).toHaveText('That page isn’t live. Redirects go to Published pages only.');
  await outside.getByLabel('Goes to').fill('/paths');
  await outside.getByRole('button', { name: 'Add redirect' }).click();
  await expect(outside).toBeHidden();
  await expect(page.locator('[data-redirects-status]')).toHaveText(`Redirect added: /paths/e2e-${stamp} goes to /paths once the next content Release is live.`);

  // Pointing at that old address lands on its final one.
  await add(`/paths/e2e-${stamp}-older`, `/paths/e2e-${stamp}`, 'Older still');
  await expect(page.locator('[data-redirects-status]')).toHaveText(`Redirect added: /paths/e2e-${stamp}-older goes to /paths once the next content Release is live.`);
  const row = section.getByRole('row').filter({ hasText: `/paths/e2e-${stamp}-older` });
  await expect(row).toContainText('Older still');

  // Never live, so it can go.
  await row.getByRole('button', { name: `Remove the redirect from /paths/e2e-${stamp}-older` }).click();
  await expect(page.locator('[data-redirects-status]')).toHaveText(`Redirect from /paths/e2e-${stamp}-older removed.`);
  await expect(row).toHaveCount(0);
  releaseContent();
});

test('a Draft’s address changes in the editor; a page that has been live warns that its old address will redirect', async ({ page }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin/content', email);
  await expect(page.locator('[data-items]')).toHaveAttribute('aria-busy', 'false');
  const ids = await page.evaluate(async () => {
    const items = ((await (await fetch('/api/admin/content/items')).json()) as { items: { id: number; slug: string; kind: string }[] }).items;
    return { draft: items.find((i) => i.slug === 'draft-lesson')!.id, live: items.find((i) => i.kind === 'path' && i.slug === 'fixture-glitching')!.id };
  });

  await page.goto(`/admin/content/edit?id=${ids.live}`);
  await expect(page.locator('[data-address]')).toHaveText('/paths/fixture-glitching');
  await page.getByRole('button', { name: 'Change address…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change address' });
  await expect(dialog.locator('[data-address-warning]')).toContainText('This Path has been live at /paths/fixture-glitching. That address and each of its Lessons’ will redirect');
  await dialog.getByLabel('New address').fill('Not OK');
  await dialog.getByRole('button', { name: 'Change address' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Use lowercase letters and numbers, with hyphens between words.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await page.goto(`/admin/content/edit?id=${ids.draft}`);
  await expect(page.locator('[data-address]')).toHaveText(/\/draft-lesson$/);
  const before = (await page.locator('[data-address]').textContent())!;
  await page.getByRole('button', { name: 'Change address…' }).click();
  await expect(dialog.locator('[data-address-warning]')).toBeHidden();
  const renamed = `draft-lesson-${Date.now().toString(36)}`;
  await dialog.getByLabel('New address').fill(renamed);
  await dialog.getByRole('button', { name: 'Change address' }).click();
  await expect(dialog).toBeHidden();
  const url = before.replace(/draft-lesson$/, renamed);
  await expect(page.locator('[data-address]')).toHaveText(url);
  await expect(page.locator('[data-save-status]')).toHaveText(`Address changed to ${url}.`);
  // And back, so other runs find it.
  await page.getByRole('button', { name: 'Change address…' }).click();
  await dialog.getByLabel('New address').fill('draft-lesson');
  await dialog.getByRole('button', { name: 'Change address' }).click();
  await expect(page.locator('[data-address]')).toHaveText(before);
});

// Broken links and missing pages (spec #139, ticket #159).
test('a missing page someone asked for is listed, on the Overview too, and Add redirect starts from it', async ({ page }) => {
  const missing = `/paths/e2e-missing-${Date.now().toString(36)}`;
  expect((await page.request.get(missing)).status()).toBe(404);
  expect((await page.request.get(missing)).status()).toBe(404);

  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin', email);
  const card = page.getByRole('region', { name: 'Search & links' });
  await expect(card.getByRole('listitem').filter({ hasText: /missing pages? asked for this month/ })).toBeVisible();
  await card.getByRole('link', { name: 'Open Search & links' }).click();

  const table = page.locator('[data-missing]');
  await expect(table).toHaveAttribute('aria-busy', 'false');
  const row = table.getByRole('row').filter({ hasText: missing });
  await expect(row.getByRole('cell').nth(1)).toHaveText('2');
  await expect(page.locator('[data-broken-lede]')).toContainText(/Last checked|Not checked yet/);

  await row.getByRole('button', { name: `Add a redirect from ${missing}` }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a redirect' });
  await expect(dialog.getByLabel('Old address')).toHaveValue(missing);
  await expect(dialog.getByLabel('Goes to')).toBeFocused();
  await dialog.getByLabel('Goes to').fill('/paths');
  await dialog.getByLabel('Why').fill('Asked for in e2e');
  await dialog.getByRole('button', { name: 'Add redirect' }).click();
  // With a redirect, it's dealt with: off the list.
  await expect(table.getByRole('row').filter({ hasText: missing })).toHaveCount(0);
  releaseContent();
});
