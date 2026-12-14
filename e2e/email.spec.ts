import { expect, test } from '@playwright/test';
import { expectEmailFrame, needsDatabase, signIn, sinkEmail } from './helpers.ts';

// Restyled emails (spec #95, ticket #105).

test('the email logo is served by the site at 1× and 2×', async ({ request }) => {
  for (const [file, px] of [['logo.png', 20], ['logo@2x.png', 40]] as const) {
    const res = await request.get(`/email/${file}`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
    const png = await res.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([px, px]);
  }
});

test.describe('the mail sink', () => {
  test.skip(needsDatabase, 'needs the dev/test Postgres cluster (TEST_DATABASE_URL)');

  test('holds a sign-in code email in the new frame, with the code on the Signal panel and a plain-text part', async ({ page }) => {
    const email = await signIn(page, '/');
    const sent = await sinkEmail(page, email, 'sign-in-code');
    expectEmailFrame(sent.html);
    const code = /\b(\d{6})\b/.exec(sent.text)?.[1];
    expect(code).toBeTruthy();
    expect(sent.html).toMatch(new RegExp(`class="code"[^>]*background-color:#fbe4d8[^>]*>${code}<`));
  });
});
