import { expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { needsDatabase } from './helpers.ts';

test('a Visitor sends a message from the contact form', async ({ page }) => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` });
  await page.goto('/');
  await page.getByRole('link', { name: 'Contact' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Contact' })).toBeVisible();

  // A too-short message is pointed out, and nothing is sent.
  const email = `contact-${Date.now()}@test.hwdojo.com`;
  await page.getByLabel('Your email address').fill(email);
  await page.getByLabel('Message').fill('hi');
  await page.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByRole('status')).toContainText('Check the highlighted fields');
  await expect(page.getByLabel('Message')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Message')).toBeFocused();

  await page.getByLabel('Topic').selectOption({ label: 'Passes and payments' });
  await page.getByLabel('Message').fill('Can I move my Pass to a different email address?');
  await page.getByRole('button', { name: 'Send Message' }).click();
  await expect(page.getByRole('status')).toHaveText(`Thanks. Your message is on its way, and we’ll reply to ${email}.`);
  await expect(page.getByLabel('Message')).toHaveValue('');
});

// The answers below are stubbed, so these need no database.
const sizes = {
  'a small phone': { width: 320, height: 568 },
  'a phone with its keyboard open': { width: 390, height: 480 },
  desktop: { width: 1280, height: 720 },
};
const EMAIL = 'visitor@example.com';
const MESSAGE = 'Can I move my Pass to a different email address?';
const SENT = `Thanks. Your message is on its way, and we’ll reply to ${EMAIL}.`;
const FIELDS = 'Check the highlighted fields: a valid email, a topic, and a message of at least 10 characters.';
const NOT_SENT = 'Your message didn’t send. Try again, or email support@hwdojo.com.';
const failures: Record<string, { answer: (route: Route) => Promise<void>; text: string }> = {
  'too many messages': {
    answer: (route) => route.fulfill({ status: 429, json: { code: 'TOO_MANY' } }),
    text: 'You’ve sent several messages recently. Try again in an hour, or email support@hwdojo.com.',
  },
  'a failed check': { answer: (route) => route.fulfill({ status: 403, json: { code: 'TURNSTILE_FAILED' } }), text: 'Please complete the check and try again.' },
  'a server error': { answer: (route) => route.fulfill({ status: 500, body: 'Internal Server Error' }), text: NOT_SENT },
  'a dropped connection': { answer: (route) => route.abort('connectionreset'), text: NOT_SENT },
};

/** Whether all of it shows between the top bar and, on phones, the tab bar. */
const inView = (target: Locator) =>
  target.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
    const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
    const bottom = bar?.height ? bar.top : innerHeight;
    return box.height > 0 && box.top >= top - 1 && box.bottom <= bottom + 1;
  });

/** Presses Send Message with the button just above the bottom edge, and holds the answer until the returned function is called. */
async function send(page: Page, answer: (route: Route) => Promise<void>) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.unroute('**/api/contact');
  await page.route('**/api/contact', async (route) => {
    await held;
    await answer(route);
  });
  const button = page.getByRole('button', { name: 'Send Message' });
  await expect(button).toBeEnabled();
  await button.evaluate((el) => {
    const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
    window.scrollBy(0, Math.ceil(el.getBoundingClientRect().bottom - (bar?.height ? bar.top : innerHeight)));
  });
  await button.click();
  await expect(page.getByRole('status')).toHaveText('Sending…');
  return release;
}

for (const [size, viewport] of Object.entries(sizes)) {
  test.describe(`the contact form's result on ${size}`, () => {
    test.use({ viewport });

    test.beforeEach(async ({ page }) => {
      await page.goto('/contact');
      await page.getByLabel('Your email address').fill(EMAIL);
      await page.getByLabel('Topic').selectOption({ label: 'Passes and payments' });
      await page.getByLabel('Message').fill(MESSAGE);
    });

    test('a sent message says so in view, and only then clears the form', async ({ page }) => {
      const status = page.getByRole('status');
      const release = await send(page, (route) => route.fulfill({ json: { ok: true } }));
      // Sending… moves nothing: on a short screen the status is still out of view above the form.
      if (size !== 'desktop') expect(await inView(status)).toBe(false);
      await expect(page.getByLabel('Message')).toHaveValue(MESSAGE);

      release();
      await expect(status).toHaveText(SENT);
      await expect.poll(() => inView(status)).toBe(true);
      await expect(page.getByLabel('Your email address')).toHaveValue('');
      await expect(page.getByLabel('Message')).toHaveValue('');
    });

    for (const [name, { answer, text }] of Object.entries(failures)) {
      test(`${name} says so in view and keeps what was typed`, async ({ page }) => {
        const status = page.getByRole('status');
        const release = await send(page, answer);
        release();
        await expect(status).toHaveText(text);
        await expect(status).toHaveAttribute('aria-live', 'polite');
        await expect.poll(() => inView(status)).toBe(true);
        await expect(page.getByLabel('Your email address')).toHaveValue(EMAIL);
        await expect(page.getByLabel('Topic')).toHaveValue('passes');
        await expect(page.getByLabel('Message')).toHaveValue(MESSAGE);
      });
    }

    test('field errors focus the first field in view and describe each one until the next send', async ({ page }) => {
      const status = page.getByRole('status');
      const email = page.getByLabel('Your email address');
      const message = page.getByLabel('Message');
      await email.fill('visitor');
      await message.fill('hi');
      const refuse = await send(page, (route) => route.fulfill({ status: 400, json: { code: 'BAD_REQUEST', fields: ['email', 'message'] } }));
      refuse();
      await expect(status).toHaveText(FIELDS);
      await expect(email).toBeFocused();
      await expect.poll(() => inView(email)).toBe(true);
      for (const field of [email, message]) {
        await expect(field).toHaveAttribute('aria-invalid', 'true');
        await expect(field).toHaveAccessibleDescription(FIELDS);
      }
      await expect(page.getByLabel('Topic')).not.toHaveAttribute('aria-describedby');
      // The focused field reads the reason, so the live region does not say it as well.
      await expect(status).toHaveAttribute('aria-live', 'off');
      await expect(email).toHaveValue('visitor');
      await expect(message).toHaveValue('hi');

      await email.fill(EMAIL);
      await message.fill(MESSAGE);
      const accept = await send(page, (route) => route.fulfill({ json: { ok: true } }));
      for (const field of [email, message]) {
        await expect(field).not.toHaveAttribute('aria-invalid');
        await expect(field).not.toHaveAttribute('aria-describedby');
      }
      await expect(status).toHaveAttribute('aria-live', 'polite');
      accept();
      await expect(status).toHaveText(SENT);
      await expect.poll(() => inView(status)).toBe(true);
    });

    test('field errors sent from inside the first invalid field are read by the live region', async ({ page }) => {
      const email = page.getByLabel('Your email address');
      await page.route('**/api/contact', (route) => route.fulfill({ status: 400, json: { code: 'BAD_REQUEST', fields: ['email'] } }));
      await email.fill('visitor');
      await email.press('Enter');
      await expect(page.getByRole('status')).toHaveText(FIELDS);
      await expect(page.getByRole('status')).toHaveAttribute('aria-live', 'polite');
      await expect(email).toBeFocused();
      await expect.poll(() => inView(email)).toBe(true);
    });
  });
}
