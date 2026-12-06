import { expect, test } from '@playwright/test';
import { makeAdmin, needsDatabase, signIn } from './helpers.ts';

// The media library (spec #139, ticket #153).
test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');
test.describe.configure({ timeout: 120_000 });

const tag = Date.now().toString(36);
const SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90" onload="alert(1)"><script>alert(2)</script><rect width="160" height="90" fill="#2a6"/><text x="10" y="50">UART ${tag}</text></svg>`,
);

test('a writer uploads to the library, sets default alt text, puts the image in a figure, and the library guards what pages use', async ({ page, browser }) => {
  const email = await signIn(page, '/');
  makeAdmin(email);
  await signIn(page, '/admin', email);
  const origin = new URL(page.url()).origin;
  // Requests from the page itself, on the browser's live connection (the test's own API client sits idle while the UI works).
  const call = (path: string, method = 'GET') =>
    page.evaluate(
      async ({ p, m }) => {
        const res = await fetch(p, { method: m, credentials: 'same-origin', ...(m === 'POST' ? { headers: { 'content-type': 'application/json' }, body: '{}' } : {}) });
        return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
      },
      { p: path, m: method },
    );
  const created = await page.request.post('/api/admin/content/items', { data: { kind: 'lesson', title: `Media ${tag}`, pathSlug: 'fixture-glitching' }, headers: { origin } });
  const { id } = (await created.json()) as { id: number };
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/admin/content/edit?id=${id}`);
  await expect(page.locator('.hw-doc')).toHaveAttribute('contenteditable', 'true');

  // A figure, its image chosen from the library.
  await page.locator('.hw-doc > *').last().click();
  await page.locator('.hw-gutter').getByRole('button', { name: 'Add a block below' }).click();
  await page.getByRole('menuitem', { name: 'Figure' }).click();
  const figure = page.locator('.hw-figure').last();
  await figure.getByLabel('Image', { exact: true }).selectOption({ label: 'From the media library…' });
  const library = page.getByRole('dialog', { name: 'Media library' });
  await expect(library).toBeVisible();
  await expect(library.getByText('photo location data is removed', { exact: false })).toBeVisible();

  // Not an image: refused with a clear message.
  let chooser = page.waitForEvent('filechooser');
  await library.getByRole('button', { name: 'Upload…' }).click();
  await (await chooser).setFiles({ name: 'notes.png', mimeType: 'image/png', buffer: Buffer.from('not really a picture') });
  await expect(library.getByRole('status')).toHaveText('Use a PNG, JPEG, WebP, AVIF, GIF or SVG image.');

  // An SVG: in, cleaned, findable.
  chooser = page.waitForEvent('filechooser');
  await library.getByRole('button', { name: 'Upload…' }).click();
  await (await chooser).setFiles({ name: `uart-${tag}.svg`, mimeType: 'image/svg+xml', buffer: SVG });
  await expect(library.getByRole('status')).toHaveText(`uart-${tag}.svg added to the library.`);
  await library.getByRole('searchbox').fill(`uart-${tag}`);
  const card = library.locator('.media-card').filter({ hasText: `uart-${tag}.svg` });
  await expect(card).toHaveCount(1);
  await expect(card.getByText('160 × 90, SVG')).toBeVisible();
  await expect(card.getByText('Not used yet')).toBeVisible();
  await card.getByLabel('Default alt text').fill('A UART header drawn as a green block');
  await card.getByLabel('Default alt text').press('Tab');
  await expect(library.getByRole('status')).toHaveText('Default alt text saved.');

  await card.getByRole('button', { name: 'Use this image' }).click();
  await expect(library).toBeHidden();
  await expect(figure.locator('img')).toBeVisible();
  // The default alt text is suggested; this figure's own can differ.
  await expect(figure.getByLabel('Alt text (what the image shows)')).toHaveValue('A UART header drawn as a green block');
  await figure.getByLabel('Alt text (what the image shows)').fill('The UART header, TX on the left');
  await expect.poll(async () => (JSON.parse((await call(`/api/admin/content/items/${id}`)).text) as { body: string }).body, { timeout: 15_000 }).toContain('The UART header, TX on the left');

  // The stored SVG has no script, and its only address is admin-only.
  const src = (await figure.locator('img').getAttribute('src'))!;
  expect(src).toMatch(/^\/api\/admin\/content\/images\/[0-9a-f]{64}$/);
  const served = await call(src);
  expect(served.type).toBe('image/svg+xml');
  expect(served.text).toContain(`UART ${tag}`);
  expect(served.text).not.toMatch(/script|onload/i);
  const stranger = await (await browser.newContext()).newPage();
  expect((await stranger.request.get(new URL(src, origin).toString())).status()).toBe(404);

  // Now used by this Draft: no public address yet, and it can't be deleted.
  await figure.getByLabel('Image', { exact: true }).selectOption({ label: 'From the media library…' });
  await library.getByRole('searchbox').fill(`uart-${tag}`);
  await expect(card.getByText('Used by 1 page. Drafts only: no public address yet')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  const sha = src.split('/').pop()!;
  expect((await call(`/api/admin/content/media/${sha}/delete`, 'POST')).status).toBe(409);
  await library.getByRole('button', { name: 'Close' }).click();
  await expect(library).toBeHidden();

  expect((await call(`/api/admin/content/items/${id}/delete`, 'POST')).status).toBe(200);
});
