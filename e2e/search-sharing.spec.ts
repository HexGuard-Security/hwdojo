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
  await page.getByRole('link', { name: 'Search & links' }).click();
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
