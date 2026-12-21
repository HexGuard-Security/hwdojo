import { expect, test } from '@playwright/test';

test('the landing page is served by the server', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/hwdojo/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Open a real board in your browser, and learn to take it apart.',
  );
  await expect(page.getByRole('link', { name: 'Browse Paths' })).toHaveAttribute('href', '/paths');
  await expect(page.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/sign-in?next=%2F');
});

test.describe('the scope capture hero', () => {
  test.use({ javaScriptEnabled: false });

  test('renders without JavaScript, with a text alternative, decode and readouts', async ({ page }) => {
    await page.goto('/');
    const capture = page.getByRole('img', { name: /serial capture of the bytes 0x68 and 0x77/ });
    await expect(capture).toBeVisible();
    await expect(page.locator('.decode')).toContainText("0x68 'h'");
    await expect(page.locator('.decode')).toContainText("0x77 'w'");
    for (const text of ['Channel 1', 'TX, 3.3 V', 'UART 8N1', '115 200 baud']) await expect(page.getByText(text, { exact: true })).toBeVisible();
  });

  test('comes before the headline and actions, followed by How it works, the Paths and the Bench', async ({ page }) => {
    await page.goto('/');
    const captureBox = await page.getByRole('img', { name: /serial capture/ }).boundingBox();
    const h1Box = await page.getByRole('heading', { level: 1 }).boundingBox();
    expect(captureBox!.y).toBeLessThan(h1Box!.y);
    await expect(page.getByRole('link', { name: 'Try the First Lab' })).toHaveAttribute('href', '/labs/blink-serial');
    await expect(page.getByText('UART Console · Bench')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'How it works' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: /Practise/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The Paths' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'On the Bench' })).toBeVisible();
  });
});

test('the first Lab opens its free overview before asking for sign-in at the Bench', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try the First Lab' }).click();
  await expect(page).toHaveURL('/labs/blink-serial');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Blink and serial');
  await expect(page.getByText('Free', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('15 min', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Open the Bench' }).first().click();
  await expect(page).toHaveURL('/sign-in?next=%2Flabs%2Fblink-serial%2Fbench');
});

test('unknown URLs get the 404 page', async ({ page }) => {
  const response = await page.goto('/no/such/page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'Home', exact: true })).toBeVisible();
});

test.describe('the hero carousel', () => {
  test('sits beside the pitch on wide screens, and its controls move between slides', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const carousel = page.getByRole('region', { name: 'What’s on hwdojo' });
    const h1Box = await page.getByRole('heading', { level: 1 }).boundingBox();
    const box = await carousel.boundingBox();
    expect(box!.x).toBeGreaterThan(h1Box!.x + h1Box!.width - 1);
    await expect(carousel.getByRole('link', { name: 'Real firmware, running in your browser' })).toHaveAttribute('href', '/labs');
    await expect(carousel.getByRole('link', { name: /SHURIKEN/ })).toHaveCount(0);
    await carousel.getByRole('button', { name: 'Next slide' }).click();
    await expect(carousel.getByRole('button', { name: 'Show “From your first multimeter reading to dumping firmware”' })).toHaveAttribute('aria-current', 'true');
    const toggle = carousel.getByRole('button', { name: 'Pause the slides' });
    await toggle.click();
    await expect(carousel.getByRole('button', { name: 'Play the slides' })).toBeVisible();
  });

  test('never moves on its own for reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const carousel = page.getByRole('region', { name: 'What’s on hwdojo' });
    await expect(carousel.getByRole('button', { name: 'Play the slides' })).toBeVisible();
  });

  test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('is a row of slides with no controls', async ({ page }) => {
      await page.goto('/');
      const carousel = page.getByRole('region', { name: 'What’s on hwdojo' });
      await expect(carousel.getByRole('link', { name: 'Real firmware, running in your browser' })).toBeVisible();
      await expect(carousel.getByRole('button')).toHaveCount(0);
    });
  });
});
