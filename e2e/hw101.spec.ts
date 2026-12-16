import { createRequire } from 'node:module';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { codeFor, giveRole, makeAdmin, makeForumRegular, needsDatabase, signIn, sinkEmail } from './helpers.ts';

/** The server's image library: the repository's root doesn't have its own. */
const sharp = createRequire(new URL('../apps/server/package.json', import.meta.url))('sharp') as (o: object) => { png(): { toBuffer(): Promise<Buffer> } };

// hw101.me (ADR 0009) on the same server: the e2e server answers for hw101.localhost too
// (HW101_BASE_URL in playwright.config.ts). Chromium resolves *.localhost to this machine.
const port = Number(process.env.E2E_PORT ?? 4190);
const hw101 = (path: string) => `http://hw101.localhost:${port}${path}`;

test.describe('hw101.me', () => {
  for (const path of ['/', '/villages', '/villages/seasides-2026', '/villages/seasides-2025', '/news', '/talks', '/crew', '/invite', '/code-of-conduct', '/privacy', '/sign-in', '/no-such-page']) {
    test(`${path} renders and passes axe (WCAG 2.2 AA)`, async ({ page }) => {
      const res = await page.goto(hw101(path));
      expect(res?.status()).toBe(path === '/no-such-page' ? 404 : 200);
      await expect(page).toHaveTitle(/· HW101$/);
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('.cf-turnstile').analyze();
      expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
    });
  }

  test('keyboard focus is visible on every link in the header', async ({ page }) => {
    await page.goto(hw101('/'));
    const links = page.locator('.site-header a');
    const count = await links.count();
    expect(count).toBeGreaterThan(5);
    for (let i = 0; i < count; i += 1) {
      await links.nth(i).focus();
      const outline = await links.nth(i).evaluate((el) => getComputedStyle(el).outlineStyle);
      expect(outline, await links.nth(i).innerText()).not.toBe('none');
    }
  });

  test('old URLs land on their new pages', async ({ page }) => {
    await page.goto(hw101('/2025/team.html'));
    await expect(page).toHaveURL(hw101('/crew'));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/people who run the villages/i);
  });

  test('hwdojo stays hwdojo on its own host', async ({ page }) => {
    await page.goto('/');
    await expect(page).not.toHaveTitle(/HW101/);
  });
});

// Accounts on hw101.me (plan 2): sign in, join, a profile, settings, leaving, and HWDOJO's Terms step.
const axe = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('.cf-turnstile').analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
};

test.describe('accounts on hw101.me', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  test('a person signs in with an email code, joins, edits their profile and leaves; hwdojo.com then asks for its Terms', async ({ page }) => {
    const n = `${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;
    const email = `e2e-hw101-${n}@test.hwdojo.com`;
    const handle = `e2e-${n}`;
    // Each run its own client IP, as Cloudflare would give.
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `198.51.100.${Number(n) % 250}` });

    await page.goto(hw101('/villages'));
    await page.locator('[data-account]').getByRole('link', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fvillages/);
    await expect(page.getByText('You must be 18 or over to join HW101.')).toBeVisible();
    // One step at a time, and no provider buttons when the server offers none.
    await expect(page.getByLabel('Sign-in code')).toBeHidden();
    await expect(page.getByLabel('Code from your app, or a backup code')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Continue with GitHub' })).toBeHidden();
    await axe(page);

    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await expect(page.getByText(`We sent a 6-digit code to ${email}`)).toBeVisible();
    await expect(page.getByLabel('Email')).toBeHidden();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email, 'hw101-sign-in-code'));
    await page.getByRole('button', { name: 'Sign in' }).click();

    // Not a Member yet: choose a handle.
    await expect(page).toHaveURL(/\/join\?next=%2Fvillages/);
    await expect(page.locator('[data-account]').getByRole('link', { name: 'Join' })).toBeVisible();
    await axe(page);
    await page.getByLabel('Handle').fill(handle);
    await page.getByLabel('Display name').fill('E2E Member');
    await page.getByLabel("I'm 18 or over.").check();
    await page.getByLabel('I accept the Code of Conduct.').check();
    await page.getByRole('button', { name: 'Join HW101' }).click();
    await expect(page).toHaveURL(hw101('/villages'));
    await expect(page.locator('[data-account]').getByRole('link', { name: `@${handle}` })).toBeVisible();

    // The profile, rendered by the server into the site's shell.
    await page.goto(hw101(`/u/${handle}`));
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('E2E Member');
    await expect(page).toHaveTitle(`E2E Member (@${handle}) · HW101`);
    await expect(page.locator('main')).not.toContainText(email);
    await axe(page);

    // Settings: a bio and a link show on the profile.
    await page.locator('[data-account]').getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByLabel('Display name')).toHaveValue('E2E Member');
    await axe(page);
    await page.getByLabel(/About you/).fill('Glitching things for fun.');
    await page.getByLabel(/Links/).fill('https://example.org/e2e');
    await page.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.locator('[data-status]')).toHaveText(/Saved/);
    await page.goto(hw101(`/u/${handle}`));
    await expect(page.getByText('Glitching things for fun.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'example.org/e2e' })).toHaveAttribute('rel', 'nofollow ugc noopener');

    // Leaving keeps the account; the profile is gone.
    await page.goto(hw101('/settings'));
    await page.getByLabel('Type your handle to confirm').fill(handle);
    await page.getByRole('button', { name: 'Leave HW101' }).click();
    await expect(page).toHaveURL(hw101('/'));
    expect((await page.goto(hw101(`/u/${handle}`)))?.status()).toBe(404);

    // hwdojo.com: the same account, made on hw101.me, accepts HWDOJO's Terms before anything else.
    await page.goto('/sign-in?next=%2Fpaths');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Email Me a Code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText(/You made your Account on hw101.me/)).toBeVisible();
    await axe(page);
    expect((await page.request.get('/api/account/settings')).status()).toBe(401);
    await page.getByRole('button', { name: 'Accept and Continue' }).click();
    await expect(page).toHaveURL(/\/paths$/);
    expect((await page.request.get('/api/account/settings')).status()).toBe(200);
  });

  test('an account made on hw101.me can read HWDOJO\'s Terms, and delete itself instead of accepting', async ({ page }) => {
    const n = `${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;
    const email = `e2e-hw101-del-${n}@test.hwdojo.com`;
    await page.setExtraHTTPHeaders({ 'cf-connecting-ip': `198.51.100.${(Number(n) % 250) + 1}` });
    await page.goto(hw101('/sign-in'));
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email, 'hw101-sign-in-code'));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/join/);

    await page.goto('/sign-in');
    await page.getByLabel('Email address').fill(email);
    await page.getByRole('button', { name: 'Email Me a Code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email));
    await page.getByRole('button', { name: 'Sign In' }).click();
    await expect(page.getByText(/You made your Account on hw101.me/)).toBeVisible();

    // The Terms open, and stay open.
    await page.goto('/legal/terms');
    await page.waitForLoadState('networkidle');
    await expect(page).toHaveURL(/\/legal\/terms$/);
    // Any other page sends it back to the Terms step.
    await page.goto('/paths');
    await expect(page).toHaveURL(/\/sign-in\?step=terms&next=%2Fpaths/);
    await expect(page.getByText(/You made your Account on hw101.me/)).toBeVisible();

    await page.getByLabel('Type DELETE to confirm').fill('DELETE');
    await page.getByRole('button', { name: 'Delete My Account' }).click();
    await expect(page).toHaveURL(/\/account-deleted$/);
  });
});

// The forum (plan 3a): post, reply, edit, report, moderate, suspend, search.
test.describe('the HW101 forum', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  /** A new HW101 Member in their own browser, signed in on hw101.me and joined. */
  async function member(browser: import('@playwright/test').Browser, tag: string, ip: number) {
    const context = await browser.newContext({ extraHTTPHeaders: { 'cf-connecting-ip': `198.51.100.${ip}` } });
    const page = await context.newPage();
    const n = `${Date.now() % 1_000_000}${Math.floor(Math.random() * 100)}`;
    const email = `e2e-forum-${tag}-${n}@test.hwdojo.com`;
    const handle = `f${tag}${n}`.slice(0, 24);
    await page.goto(hw101('/sign-in'));
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    await page.getByLabel('Sign-in code').fill(await codeFor(page, email, 'hw101-sign-in-code'));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/join/);
    await page.getByLabel('Handle').fill(handle);
    await page.getByLabel("I'm 18 or over.").check();
    await page.getByLabel('I accept the Code of Conduct.').check();
    await page.getByRole('button', { name: 'Join HW101' }).click();
    await expect(page.locator('[data-account]').getByRole('link', { name: `@${handle}` })).toBeVisible();
    return { page, email, handle };
  }

  test('Members post, reply, edit and report; a Moderator hides and suspends; search finds it', async ({ browser, page: adminPage }) => {
    const word = `zx${Date.now() % 100000}probe`;
    const a = await member(browser, 'a', 61);
    const b = await member(browser, 'b', 62);
    const c = await member(browser, 'c', 63);

    // A starts a thread in Help.
    await a.page.goto(hw101('/forum/new?category=help'));
    await expect(a.page.getByLabel('Category')).toHaveValue('help');
    await axe(a.page);
    await a.page.getByLabel('Title').fill(`Finding UART on the ${word} board`);
    await a.page.getByLabel('Post').fill('Three pads near the **SoC**. Which one is TX?');
    await a.page.getByRole('button', { name: 'Start the thread' }).click();
    await expect(a.page).toHaveURL(/\/forum\/t\/\d+-finding-uart-on-the-/);
    const threadUrl = a.page.url();
    await expect(a.page.getByRole('heading', { level: 1 })).toHaveText(`Finding UART on the ${word} board`);
    await expect(a.page.locator('.post-body strong')).toHaveText('SoC');

    // B replies.
    await b.page.goto(threadUrl);
    await b.page.getByLabel('Your reply').fill('Probe with a scope while it boots: TX is the one that wiggles.');
    await b.page.getByRole('button', { name: 'Post reply' }).click();
    await expect(b.page.getByText('TX is the one that wiggles.')).toBeVisible();

    // A edits the opener within the window.
    await a.page.reload();
    await a.page.locator('.post').first().getByRole('button', { name: 'Edit' }).click();
    await a.page.getByLabel('Edit your post').fill('Three pads near the SoC. Which one is TX? (3.3 V)');
    const asked = a.page.waitForRequest((r) => r.isNavigationRequest() && /[?&]fresh=\d+/.test(r.url()));
    await a.page.getByRole('button', { name: 'Save' }).click();
    await asked;
    await expect(a.page.getByText('Which one is TX? (3.3 V)')).toBeVisible();

    // The page came back with a one-off query past any cache; the address is the plain one again.
    expect(new URL(a.page.url()).search).toBe('');
    await expect(a.page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Forum' })).toHaveAttribute('aria-current', 'page');

    // C reports B's reply.
    await c.page.goto(threadUrl);
    await axe(c.page);
    await c.page.locator('.post').nth(1).getByRole('button', { name: 'Report' }).click();
    await c.page.getByLabel('Why').selectOption('spam');
    await c.page.getByRole('button', { name: 'Send report' }).click();
    await expect(c.page.getByText('Thanks. The moderators will look at it.')).toBeVisible();

    // An Admin makes a Moderator, who hides the reply and suspends B from the forum.
    const adminEmail = await signIn(adminPage, '/');
    makeAdmin(adminEmail);
    const modContext = await browser.newContext({ extraHTTPHeaders: { 'cf-connecting-ip': '198.51.100.64' } });
    const mod = await modContext.newPage();
    const modEmail = await signIn(mod, '/');
    await adminPage.goto('/admin');
    await giveRole(adminPage, modEmail, 'moderator');
    await mod.goto('/admin');
    await expect(mod).toHaveURL(/\/admin\/community$/);
    await expect(mod.getByText(`Post by @${b.handle}`)).toBeVisible();
    await axe(mod);
    await mod.locator('[data-queue] > li').filter({ hasText: `Post by @${b.handle}` }).getByRole('button', { name: 'Hide Post' }).click();
    await mod.getByLabel('Reason').fill('Spam per report');
    await mod.getByRole('button', { name: 'Confirm' }).click();
    await expect(mod.getByText('Done.')).toBeVisible();
    await mod.getByLabel('Handle').fill(b.handle);
    await mod.getByRole('button', { name: 'Find' }).click();
    await mod.locator('[data-member]').getByRole('button', { name: 'Suspend…' }).click();
    await mod.getByLabel('For').selectOption('1');
    await mod.getByLabel('Reason').fill('Spam');
    await mod.getByRole('button', { name: 'Confirm' }).click();
    await expect(mod.locator('[data-member]').getByText(/^Suspended until/)).toBeVisible();
    await expect(mod.locator('[data-record]')).toContainText('Spam per report');

    // Everyone sees the reply hidden; B can't post while suspended.
    await b.page.goto(threadUrl);
    await expect(b.page.getByText('Hidden by a moderator.')).toBeVisible();
    await expect(b.page.getByText('TX is the one that wiggles.')).toHaveCount(0);
    await b.page.getByLabel('Your reply').fill('Hello again');
    await b.page.getByRole('button', { name: 'Post reply' }).click();
    await expect(b.page.getByRole('status').filter({ hasText: 'suspended from the forum' })).toBeVisible();

    // Search finds the thread; the forum pages pass axe.
    await a.page.goto(hw101(`/forum/search?q=${word}`));
    await expect(a.page.getByRole('link', { name: `Finding UART on the ${word} board` })).toBeVisible();
    await axe(a.page);
    await a.page.goto(hw101('/forum'));
    await expect(a.page.getByRole('link', { name: `Finding UART on the ${word} board` })).toBeVisible();
    await axe(a.page);
    await a.page.goto(hw101('/'));
    await expect(a.page.locator('[data-forum-recent]').getByRole('link', { name: `Finding UART on the ${word} board` })).toBeVisible();
  });

  // Plan 3b: images, emails about replies, and village badges.
  test('a post holds an image, its author hears about a reply and can stop that, and a Moderator awards a badge', async ({ browser, page: adminPage }) => {
    const word = `qv${Date.now() % 100000}board`;
    const a = await member(browser, 'i', 71);
    const b = await member(browser, 'j', 72);

    // A new Member can't add images yet, and is told so.
    const photo = { name: 'pads.png', mimeType: 'image/png', buffer: await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#ff5a1f' } }).png().toBuffer() };
    const addImage = async () => {
      await a.page.locator('.add-image input[type="file"]').setInputFiles(photo);
      await a.page.getByLabel('What does the image show?').fill('Three [bare] pads');
      await a.page.getByRole('button', { name: 'Add to post' }).click();
    };
    await a.page.goto(hw101('/forum/new?category=teardowns-and-projects'));
    await expect(a.page.getByRole('button', { name: 'Start the thread' })).toBeEnabled();
    await addImage();
    await expect(a.page.getByText('New members can’t add images yet.')).toBeVisible();
    await a.page.getByRole('button', { name: 'Cancel' }).click();

    makeForumRegular(a.handle);
    await a.page.getByLabel('Title').fill(`What is on this ${word}`);
    await a.page.getByLabel('Post', { exact: true }).fill('Found these:');
    await addImage();
    await expect(a.page.getByText('Image added to your post.')).toBeVisible();
    await expect(a.page.getByLabel('Post', { exact: true })).toHaveValue(/^Found these:\n\n!\[Three bare pads\]\(\/forum\/images\/[0-9a-f]{32}\.webp\)\n\n$/);
    await axe(a.page);
    await a.page.getByRole('button', { name: 'Start the thread' }).click();
    const image = a.page.getByRole('img', { name: 'Three bare pads' });
    await expect(image).toBeVisible();
    expect(await image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1600);
    const imageUrl = (await image.getAttribute('src')) ?? '';
    const threadUrl = a.page.url();

    // B replies; A hears about it, and turns that off from the email, signed out.
    await b.page.goto(threadUrl);
    await b.page.getByLabel('Your reply').fill('That middle one is ground.');
    await b.page.getByRole('button', { name: 'Post reply' }).click();
    await expect(b.page.getByText('That middle one is ground.')).toBeVisible();
    const email = await sinkEmail(b.page, a.email, 'forum-reply');
    expect(email.subject).toBe(`@${b.handle} replied in “What is on this ${word}”`);
    const link = /https?:\/\/\S+\/email-preferences\?\S+/.exec(email.text)?.[0] ?? '';
    const outside = await (await browser.newContext()).newPage();
    await outside.goto(link);
    await axe(outside);
    await outside.getByRole('button', { name: 'Turn off emails about replies' }).click();
    await expect(outside.getByText('Emails about replies are off.')).toBeVisible();
    await a.page.goto(hw101('/settings'));
    await expect(a.page.getByRole('button', { name: 'Save emails' })).toBeEnabled();
    const replies = a.page.getByLabel('Someone replies in a thread I posted in');
    await expect(replies).not.toBeChecked();
    await a.page.getByLabel('The weekly digest: new threads, every Monday').check();
    await a.page.getByRole('button', { name: 'Save emails' }).click();
    await expect(a.page.getByText('Saved.', { exact: true })).toBeVisible();
    await a.page.reload();
    await expect(a.page.getByLabel('The weekly digest: new threads, every Monday')).toBeChecked();
    await axe(a.page);

    // A Moderator awards A a badge, then hides the post: its image goes with it.
    await b.page.locator('.post').first().getByRole('button', { name: 'Report' }).click();
    await b.page.getByLabel('Why').selectOption('unsafe');
    await b.page.getByRole('button', { name: 'Send report' }).click();
    await expect(b.page.getByText('Thanks. The moderators will look at it.')).toBeVisible();
    makeAdmin(await signIn(adminPage, '/'));
    await adminPage.goto('/admin/community');
    const reported = adminPage.locator('[data-queue] > li').filter({ hasText: word });
    const shown = reported.getByRole('img', { name: 'Image 1 in the post' });
    await expect(shown).toBeVisible();
    expect(await shown.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1600);
    await adminPage.getByLabel('Handle').fill(a.handle);
    await adminPage.getByRole('button', { name: 'Find' }).click();
    await adminPage.getByRole('button', { name: 'Award Badge…' }).click();
    await adminPage.getByLabel('Village').selectOption({ label: 'Seasides 2026' });
    await adminPage.getByLabel('Badge', { exact: true }).selectOption('winner');
    await adminPage.getByLabel('Reason').fill('Won the badge challenge');
    await adminPage.getByRole('button', { name: 'Confirm' }).click();
    await expect(adminPage.locator('[data-member]').getByText('Winner · Seasides 2026')).toBeVisible();
    await axe(adminPage);
    await a.page.goto(hw101(`/u/${a.handle}`));
    await expect(a.page.getByRole('link', { name: 'Winner · Seasides 2026' })).toHaveAttribute('href', '/villages/seasides-2026');
    await axe(a.page);
    await a.page.goto(threadUrl);
    await expect(a.page.locator('.post').first().getByText('Winner · Seasides 2026')).toBeVisible();
    await axe(a.page);
    expect((await a.page.request.get(hw101(imageUrl))).status()).toBe(200);
    await reported.getByRole('button', { name: 'Hide Post' }).click();
    await adminPage.getByLabel('Reason').fill('Test of hiding');
    await adminPage.getByRole('button', { name: 'Confirm' }).click();
    await expect.poll(async () => (await a.page.request.get(hw101(imageUrl))).status()).toBe(404);
    await a.page.goto(threadUrl);
    await expect(a.page.getByRole('heading', { level: 1 })).toHaveText('A hidden thread');
  });
});
