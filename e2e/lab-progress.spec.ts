import { expect, test, type Page } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

const session = '**/api/auth/get-session';
const summary = '**/api/learning/labs';
const lab = '/labs/blink-serial';
const resume = `${lab}/bench#resume`;
const card = (page: Page) => page.locator('li[data-lab="blink-serial"]');
const action = (page: Page) => page.locator('[data-resume]').getByRole('link', { name: 'Resume lab' });

test('visitors can browse and open a Lab without requesting personal progress', async ({ page }) => {
  await page.route(session, (route) => route.fulfill({ body: 'null', contentType: 'application/json' }));
  let requests = 0;
  await page.route(summary, (route) => {
    requests++;
    return route.fulfill({ json: { items: [] } });
  });
  await page.goto('/labs');
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign In' })).toBeVisible();
  await expect(page.locator('[data-lab-notice]')).toBeHidden();
  await expect(action(page)).toBeHidden();
  await card(page).getByRole('link').click();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign In' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the Bench' })).toHaveAttribute('href', `${lab}/bench`);
  await expect(page.locator('[data-lab-notice]')).toBeHidden();
  expect(requests).toBe(0);
});

test.describe('signed-in Lab progress', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  test('saved steps follow the learner through Back, a phone overview and Account', async ({ page }) => {
    await signIn(page, '/labs');
    await card(page).getByRole('link').click();
    await expect(page).toHaveURL(lab);
    await expect(page.getByRole('link', { name: 'Open the Bench' })).toBeVisible();

    // Save one step through the same endpoint as the Bench while the catalog is in history.
    const saved = await page.request.post('/api/labs/blink-serial/steps/watch-the-led/met', {
      headers: { origin: new URL(page.url()).origin },
      data: {},
    });
    expect(saved.ok()).toBe(true);
    await page.goBack();
    await expect(card(page)).toHaveAttribute('data-progress', 'in-progress');
    await expect(page.locator('[data-resume]')).toContainText('Blink and serial');
    await expect(action(page)).toHaveAttribute('href', resume);

    await page.setViewportSize({ width: 390, height: 844 });
    await card(page).getByRole('link').click();
    const mobileResume = page.getByRole('link', { name: 'Resume lab' });
    await expect(mobileResume).toHaveAttribute('href', resume);
    await expect(page.locator('[data-overview-progress]')).toHaveCount(1);
    await expect(page.locator('[data-overview-progress]')).toContainText('1 of 3 steps met');
    await expect(page.locator('[data-lab-step][data-met="true"]')).toContainText('Watch the LED');
    await expect(page.locator('[data-lab-step][aria-current="step"]')).toContainText('Read the serial console');
    await mobileResume.click();
    await expect(page).toHaveURL(resume);
    await expect(page.locator('[data-step][aria-current="step"]')).toHaveAttribute('data-step', 'read-the-serial-console');
    await expect(page.locator('[data-resume-note]')).toBeVisible();

    await page.goto('/account');
    await expect(page.locator(`a[data-account-lab][href="${resume}"], [data-account-lab] a[href="${resume}"]`)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start with Getting started' })).toBeVisible();
    await page.goto('/');
    await expect(page.locator('[data-home-lab]')).toHaveAttribute('href', resume);
  });

  test('a second device resumes from the server and all saved steps still leave the Flag pending', async ({ page, browser }) => {
    const email = await signIn(page, '/labs');
    const origin = new URL(page.url()).origin;
    const tick = async (slug: string) => {
      const res = await page.request.post(`/api/labs/blink-serial/steps/${slug}/met`, { headers: { origin }, data: {} });
      expect(res.ok()).toBe(true);
    };
    await tick('watch-the-led');
    await tick('read-the-serial-console');
    const device = await browser.newContext({ baseURL: origin, viewport: { width: 390, height: 844 } });
    try {
      const phone = await device.newPage();
      await signIn(phone, '/labs', email);
      await expect(action(phone)).toHaveAttribute('href', resume);
      await expect(phone.locator('[data-resume]')).toContainText('Step 3 of 3');
      await action(phone).click();
      await expect(phone.locator('[data-step][aria-current="step"]')).toHaveAttribute('data-step', 'find-the-boot-banner');
      await tick('find-the-boot-banner');
      await phone.reload();
      await expect(phone.locator('[data-step-flag]')).toBeVisible();
      await phone.locator('[data-step-flag]').click();
      await expect(phone.locator('#flag-narrow-input')).toBeFocused();
      await phone.goto(lab);
      await expect(phone.getByRole('link', { name: 'Resume lab' })).toBeVisible();
      await expect(phone.locator('[data-progress-note]')).toContainText('Submit your Flag');
    } finally {
      await device.close();
    }
  });

  test('resume skips locked labs and only verified completion turns Resume into Review', async ({ page }) => {
    await signIn(page);
    let complete = false;
    await page.route(summary, (route) => route.fulfill({ json: { items: [
      { slug: 'swd-dump', state: 'in-progress', met: [], accessible: false },
      { slug: 'blink-serial', state: complete ? 'complete' : 'in-progress', accessible: true,
        met: ['watch-the-led', 'read-the-serial-console', 'find-the-boot-banner'] },
      { slug: 'uart-console', state: 'in-progress', met: [], accessible: true },
    ] } }));
    await page.goto('/labs');
    await expect(card(page)).toHaveAttribute('data-progress', 'in-progress');
    await expect(action(page)).toHaveAttribute('href', resume);
    await card(page).getByRole('link').click();
    await expect(page.getByRole('link', { name: 'Resume lab' })).toBeVisible();
    await expect(page.locator('[data-lab-step][aria-current="step"]')).toHaveCount(0);
    await expect(page.locator('[data-progress-note]')).toContainText('Submit your Flag');

    complete = true;
    await page.reload();
    await expect(page.getByRole('link', { name: 'Review lab' })).toBeVisible();
    await page.goto('/labs');
    await expect(card(page)).toHaveAttribute('data-progress', 'complete');
    await expect(action(page)).toHaveAttribute('href', '/labs/uart-console/bench#resume');
  });

  test('lab progress filters combine with access and persist, including when a Pass has expired', async ({ page }) => {
    await signIn(page);
    await page.route(summary, (route) => route.fulfill({ json: { items: [
      { slug: 'blink-serial', state: 'complete', met: [], accessible: true },
      { slug: 'swd-dump', state: 'in-progress', met: [], accessible: false },
    ] } }));
    await page.goto('/labs');
    const filter = page.getByRole('combobox', { name: 'Lab progress' });
    await expect(filter).toBeVisible();
    await filter.selectOption('complete');
    await page.reload();
    await expect(filter).toHaveValue('complete');
    await expect(page.locator('li[data-lab]:visible')).toHaveCount(1);
    await expect(card(page)).toBeVisible();
    await filter.selectOption('not-started');
    await expect(card(page)).toBeHidden();
    await filter.selectOption('in-progress');
    await page.getByRole('button', { name: 'Free', exact: true }).click();
    await expect(page.locator('[data-empty]')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(filter).toHaveValue('');
    await expect(page).toHaveURL('/labs');
    await page.locator('li[data-lab="swd-dump"] a').click();
    await expect(page.locator('[data-progress-note]')).toContainText('current Pass');
    await expect(page.getByRole('link', { name: 'See Pass options' })).toHaveAttribute('href', '/pricing');
    await expect(page.getByRole('link', { name: 'Resume lab' })).toHaveCount(0);
  });

  test('covers leave room for saved progress, so the page below never moves', async ({ page }) => {
    await signIn(page);
    let items: object[] = [];
    await page.route(summary, (route) => route.fulfill({ json: { items } }));
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [path, saved] of [['/labs', '[data-resume]'], ['/labs/uart-console', '[data-overview-progress]']] as const) {
        const open = async () => {
          const answered = page.waitForResponse(summary);
          await page.goto(path);
          await answered;
          await page.evaluate(() => document.fonts.ready);
        };
        const height = () => page.locator('.page-cover').evaluate((cover) => cover.getBoundingClientRect().height);
        items = [];
        await open();
        const before = await height();
        items = [{ slug: 'uart-console', state: 'in-progress', met: ['find-ground'], accessible: true }];
        await open();
        await expect(page.locator(saved)).toBeVisible();
        if (path === '/labs') await expect(page.locator('.page-cover .line')).toBeHidden();
        expect(await height(), `${path} at ${width}px`).toBe(before);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
  });

  test('a completed lab and an unrelated lab cannot start a different Path', async ({ page }) => {
    await signIn(page);
    await page.route('**/api/learning/progress?path=*', (route) => route.fulfill({ json: { items: [
      { kind: 'lab', slug: 'other-lab', state: 'complete' },
      { kind: 'lab', slug: 'another-lab', state: 'in-progress' },
    ] } }));
    await page.goto('/paths/getting-started');
    await expect(page.locator('[data-path-meter]')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('[data-continue]:visible')).toHaveText('Start');
  });

  test('a failed summary keeps public links usable and retries in place', async ({ page }) => {
    await signIn(page);
    await page.route(summary, (route) => route.fulfill({ json: { items: [
      { slug: 'blink-serial', state: 'in-progress', met: ['watch-the-led'], accessible: true },
    ] } }));
    await page.route(summary, (route) => route.fulfill({ status: 503, body: '{}' }), { times: 1 });
    await page.goto('/labs');
    const retry = page.getByRole('button', { name: 'Try Again' });
    await expect(retry).toBeVisible();
    await expect(card(page).getByRole('link')).toHaveAttribute('href', lab);
    await expect(action(page)).toBeHidden();
    await retry.click();
    await expect(action(page)).toHaveAttribute('href', resume);
    await expect(retry).toBeHidden();
  });
});

for (const path of ['/labs', lab]) {
  test(`a failed session check on ${path} keeps public links usable and retries in place`, async ({ page }) => {
    await page.route(session, (route) => route.fulfill({ json: {
      user: { id: 'test', name: 'Test', email: 'test@example.com' },
    } }));
    // Fail both the initial lookup and its automatic retry.
    await page.route(session, (route) => route.fulfill({ status: 503, body: '{}' }), { times: 2 });
    await page.route(summary, (route) => route.fulfill({ json: { items: [
      { slug: 'blink-serial', state: 'in-progress', met: ['watch-the-led'], accessible: true },
    ] } }));
    await page.goto(path);
    const notice = page.locator('[data-lab-notice]');
    const retry = notice.getByRole('button', { name: 'Try Again' });
    await expect(retry).toBeVisible({ timeout: 10000 });
    await expect(notice.getByRole('status')).toBeVisible();
    const publicLink = path === lab ? page.getByRole('link', { name: 'Open the Bench' }) : card(page).getByRole('link');
    await expect(publicLink).toBeVisible();
    await expect(publicLink).toHaveAttribute('href', path === lab ? `${lab}/bench` : lab);
    const resumeLink = path === lab ? page.getByRole('link', { name: 'Resume lab' }) : action(page);
    await expect(resumeLink).toBeHidden();
    await retry.press('Enter');
    await expect(resumeLink).toHaveAttribute('href', resume);
    await expect(notice).toBeHidden();
  });
}
