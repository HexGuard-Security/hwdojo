import { expect, test } from '@playwright/test';

test('the landing page is served by the server', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle(/hwdojo/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    'Open a real board in your browser, and learn to take it apart.',
  );
  await expect(page.getByRole('link', { name: 'Browse Paths' })).toHaveAttribute('href', '/paths');
  await expect(page.getByRole('link', { name: 'Sign In' })).toHaveAttribute('href', '/sign-in?next=%2Fmy-dojo');
});

test('the first Lab tour plays muted and respects a manual pause', async ({ page }) => {
  await page.goto('/');
  const tour = page.locator('[data-home-tour]');
  const video = tour.locator('video');
  await expect(video).toHaveJSProperty('muted', true);
  await expect.poll(() => video.evaluate((v) => v instanceof HTMLVideoElement ? v.currentTime : 0)).toBeGreaterThan(0);
  await tour.getByRole('button', { name: 'Turn sound on' }).click();
  await expect(video).toHaveJSProperty('muted', false);
  await tour.getByRole('button', { name: 'Pause the tour' }).click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(video).not.toBeInViewport();
  await video.scrollIntoViewIfNeeded();
  await expect(video).toHaveJSProperty('paused', true);
});

test('with reduced motion, the tour waits for Play and does not loop', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const video = page.locator('[data-home-tour] video');
  await expect(video).toHaveJSProperty('paused', true);
  await expect(video).toHaveJSProperty('loop', false);
  await page.getByRole('button', { name: 'Play the tour' }).click();
  await expect.poll(() => video.evaluate((v) => v instanceof HTMLVideoElement ? v.currentTime : 0)).toBeGreaterThan(0);
});

test.describe('the scope capture hero', () => {
  test.use({ javaScriptEnabled: false });

  test('renders without JavaScript, with a text alternative, decode and readouts', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('[data-home-tour] video')).toHaveJSProperty('controls', true);
    const capture = page.getByRole('img', { name: /serial capture of the bytes 0x68 and 0x77/ });
    await expect(capture).toBeVisible();
    await expect(page.locator('.decode')).toContainText("0x68 'h'");
    await expect(page.locator('.decode')).toContainText("0x77 'w'");
    for (const text of ['Channel 1', 'TX, 3.3 V', 'UART 8N1', '115 200 baud']) await expect(page.getByText(text, { exact: true })).toBeVisible();
  });

  test('comes after the cover’s headline and actions, followed by featured Labs, How it works, the Paths and the Bench', async ({ page }) => {
    await page.goto('/');
    const captureBox = await page.getByRole('img', { name: /serial capture/ }).boundingBox();
    const h1Box = await page.getByRole('heading', { level: 1 }).boundingBox();
    expect(captureBox!.y).toBeGreaterThan(h1Box!.y + h1Box!.height);
    const featuredBox = await page.locator('[data-featured-labs]').boundingBox();
    const howBox = await page.locator('#how-heading').boundingBox();
    expect(featuredBox!.y).toBeGreaterThan(captureBox!.y);
    expect(featuredBox!.y + featuredBox!.height).toBeLessThanOrEqual(howBox!.y);
    await expect(page.getByRole('link', { name: 'Try the First Lab' })).toHaveAttribute('href', '/labs/blink-serial');
    await expect(page.getByText('UART Console · Bench')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 2, name: 'How it works' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: /Practise/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The Paths' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'On the Bench' })).toBeVisible();
  });
});

test('featured Labs show three distinct covers with one keyboard stop per Lab', async ({ page }) => {
  await page.goto('/');
  const section = page.locator('[data-featured-labs]');
  const cards = section.locator('a[data-featured-lab]');
  await expect(section.locator('a[href="/labs"]')).toBeVisible();
  await expect(cards).toHaveCount(3);
  await expect(cards.first()).toHaveAttribute('href', '/labs/blink-serial');
  const links = await cards.evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  expect(new Set(links).size).toBe(3);
  await cards.first().focus();
  for (const [i, access] of ['Free', 'Free', 'Pass'].entries()) {
    const card = cards.nth(i);
    if (i) await page.keyboard.press('Tab');
    await expect(card).toBeFocused();
    await expect(card).toHaveAttribute('href', /^\/labs\/[a-z0-9-]+$/);
    await expect(card.getByRole('heading', { level: 3 })).toBeVisible();
    await expect(card.getByText(access, { exact: true })).toBeVisible();
    await expect(card.getByText(/\d+ min\b/)).toBeVisible();
    const art = card.locator('[data-lab-art]');
    await expect(art).toBeVisible();
    await art.scrollIntoViewIfNeeded();
    // A cover's photo has loaded. Without one the board shows: an SVG with a broken symbol
    // reference can have a visible viewport but no drawing.
    await expect.poll(() => art.evaluate((root) => {
      const photo = root.querySelector('img');
      const box = root.querySelector('svg')?.getBBox();
      return Boolean(root.closest('[inert]') && (photo ? photo.naturalWidth > 0 : box && box.width > 0 && box.height > 0));
    })).toBe(true);
  }
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(links[2]!);
  await expect(page.getByText(/needs a Pass/i)).toBeVisible();
});

test('the desktop and the tool shelf render their models without starting a Bench session', async ({ page }) => {
  const benchRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/labs/')) benchRequests.push(request.url());
  });
  await page.goto('/');
  const tools = page.locator('[aria-labelledby="bench-heading"] .model > use');
  await expect(tools).toHaveCount(9);
  const references = page.locator('use[href^="#tool-"], use[href^="#preview-"]');
  const missing = await references.evaluateAll((nodes) => nodes.flatMap((node) => {
    const { width, height } = (node as SVGUseElement).getBBox();
    return width && height ? [] : [node.getAttribute('href')];
  }));
  expect(missing).toEqual([]);
  expect(benchRequests).toEqual([]);
});

test.describe('featured Labs on a phone without JavaScript', () => {
  test.use({ viewport: { width: 360, height: 800 }, javaScriptEnabled: false });

  test('the previews fit the screen and open a free overview', async ({ page }) => {
    await page.goto('/');
    const cards = page.locator('a[data-featured-lab]');
    await expect(cards).toHaveCount(3);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const title = await cards.nth(1).getByRole('heading', { level: 3 }).textContent();
    await cards.nth(1).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title!);
    await expect(page.getByText('Free', { exact: true }).first()).toBeVisible();
    await page.goBack();
    await page.locator('[data-featured-labs] a[href="/labs"]').click();
    await expect(page).toHaveURL('/labs');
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
  test('sits beside the scope capture on wide screens, and its controls move between slides', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const carousel = page.getByRole('region', { name: 'What’s on hwdojo' });
    const captureBox = await page.getByRole('img', { name: /serial capture/ }).boundingBox();
    const box = await carousel.boundingBox();
    expect(box!.x).toBeGreaterThan(captureBox!.x + captureBox!.width - 1);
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
