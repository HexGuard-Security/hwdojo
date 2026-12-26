import { expect, test, type Page } from '@playwright/test';
import { needsDatabase, signIn } from './helpers.ts';

const CHECKPOINT_LESSON = '/paths/fixture-firmware/spi-flash-basics';
const resultFor = (page: Page, id: string) => page.locator(`[data-result-for="${id}"]`);

test('Visitors see a sign-in prompt in place of the Checkpoint, but can read the questions in the page source', async ({ page }) => {
  await page.goto(CHECKPOINT_LESSON);
  await expect(page.getByText('Sign in to track your Progress and answer the Checkpoint.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Checkpoint' })).toBeHidden();
  expect(await page.content()).toContain('Which pin selects the flash chip on the SPI bus?');
});

test.describe('signed in', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  test('a Learner answers a Checkpoint, marks a Lesson done, and sees Progress on the Path', async ({ page }) => {
    await signIn(page, CHECKPOINT_LESSON);
    await expect(page).toHaveURL(new RegExp(`${CHECKPOINT_LESSON}$`));

    const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
    // A wrong attempt: every explanation comes back.
    await checkpoint.getByLabel('Your answer').fill('0x03');
    await checkpoint.getByRole('radio', { name: 'CS' }).check();
    await checkpoint.getByRole('button', { name: 'Check Answers' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'correct' })).toHaveText('1 of 3 correct. Read the explanations and try again.');
    await expect(checkpoint.getByText(/Not quite\. Command 0x9F returns/)).toBeVisible();
    await expect(checkpoint.getByText(/Correct\. Pulling chip select low/)).toBeVisible();

    // Unlimited attempts: fix the answers and pass. Each edit clears only that question's verdict.
    await checkpoint.getByLabel('Your answer').fill(' 0x9f ');
    await expect(resultFor(page, 'jedec-command')).toBeHidden();
    await expect(resultFor(page, 'jedec-command')).toBeEmpty();
    await expect(resultFor(page, 'jedec-command')).not.toHaveAttribute('data-correct');
    await expect(resultFor(page, 'chip-select')).toContainText('Correct. Pulling chip select low');
    await expect(resultFor(page, 'data-lines')).toContainText('Not quite. DI carries data');
    await checkpoint.getByRole('checkbox', { name: 'DI' }).check();
    await expect(resultFor(page, 'data-lines')).toBeHidden();
    await expect(resultFor(page, 'chip-select')).toBeVisible();
    await checkpoint.getByRole('checkbox', { name: 'DO' }).check();
    await checkpoint.getByRole('button', { name: 'Check Answers' }).click();
    await expect(page.getByText('Checkpoint passed. This Lesson is complete.')).toBeVisible();
    for (const id of ['jedec-command', 'chip-select', 'data-lines']) {
      await expect(resultFor(page, id)).toBeVisible();
      await expect(resultFor(page, id)).toHaveAttribute('data-correct', 'true');
    }

    // Answers are remembered.
    await page.reload();
    await expect(checkpoint.getByLabel('Your answer')).toHaveValue(' 0x9f ');
    await expect(page.getByText('Checkpoint passed. This Lesson is complete.')).toBeVisible();

    // A Lesson without a Checkpoint is marked done.
    await page.goto('/paths/fixture-firmware/where-firmware-lives');
    await page.getByRole('button', { name: 'Mark as Done' }).click();
    await expect(page.getByText('✓ Done')).toBeVisible();

    // The Path page layers Progress on the static page.
    await page.goto('/paths/fixture-firmware');
    await expect(page.getByRole('link', { name: /Where firmware lives/ })).toContainText('Complete');
    await expect(page.getByRole('link', { name: /SPI flash basics/ })).toContainText('Complete');
    await expect(page.getByText('2 of 4 required Items complete')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/paths/fixture-firmware/reading-a-datasheet');
  });

  test('an answer edited during a slow submission does not get the old verdict', async ({ page }) => {
    await signIn(page, CHECKPOINT_LESSON);
    let submissions = 0;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    await page.route('**/api/learning/checkpoints/**', async (route) => {
      if (route.request().method() === 'POST') {
        submissions++;
        await held;
      }
      await route.continue();
    });

    const checkpoint = page.getByRole('region', { name: 'Checkpoint' });
    const check = checkpoint.getByRole('button', { name: 'Check Answers' });
    await checkpoint.getByLabel('Your answer').fill('0x9F');
    await checkpoint.getByRole('radio', { name: 'CS' }).check();
    await expect(check).toBeEnabled();
    await check.press('Enter');
    await expect(check).toBeDisabled();
    await expect(check).toBeFocused();
    await page.keyboard.press('Space');
    const answer = checkpoint.getByLabel('Your answer');
    await answer.fill('0x03');
    await answer.press('Enter');
    await expect.poll(() => submissions).toBe(1);
    release();

    // The response is for the old answer, so only the untouched questions get verdicts.
    await expect(resultFor(page, 'chip-select')).toContainText('Correct. Pulling chip select low');
    await expect(resultFor(page, 'data-lines')).toContainText('Not quite. DI carries data');
    await expect(check).toBeEnabled();
    await expect(resultFor(page, 'jedec-command')).toBeHidden();
    await expect(resultFor(page, 'jedec-command')).not.toHaveAttribute('data-correct');
    await expect(checkpoint.getByLabel('Your answer')).toHaveValue('0x03');

    await expect(answer).toBeFocused();
    expect(submissions).toBe(1);

    // The next submission checks the new answer.
    await check.press('Enter');
    await expect(resultFor(page, 'jedec-command')).toContainText('Not quite. Command 0x9F returns');
    await expect(resultFor(page, 'jedec-command')).toHaveAttribute('data-correct', 'false');
    await expect(check).toBeFocused();
    expect(submissions).toBe(2);
  });

  test('Check Answers keeps focus through a failed check and retry', async ({ page }) => {
    await signIn(page, CHECKPOINT_LESSON);
    const check = page.getByRole('button', { name: 'Check Answers' });
    await expect(check).toBeEnabled();
    const pending = Promise.withResolvers<void>();
    await page.route('**/api/learning/checkpoints/**', async (route) => {
      await pending.promise;
      await route.fulfill({ status: 500, json: {} });
    }, { times: 1 });

    await page.getByLabel('Your answer').fill('0x03');
    await check.press('Enter');
    await expect(check).toBeDisabled();
    await expect(check).toBeFocused();
    pending.resolve();
    await expect(page.locator('[data-progress-status]')).toHaveAttribute('data-failure');
    await expect(check).toBeEnabled();
    await expect(check).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(resultFor(page, 'jedec-command')).toContainText('Not quite.');
    await expect(check).toBeFocused();
  });
});
