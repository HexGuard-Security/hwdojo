// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { beforeEach, expect, it, vi } from 'vitest';
import { askOnce } from './consent-ask.ts';

const ANSWERED = 'hwdojo.consentAsked';
const block = (id: string, keys: Parameters<typeof t>[0][]) =>
  `<script type="application/json" id="${id}">${JSON.stringify(Object.fromEntries(keys.map((k) => [k, t(k)])))}</script>`;

const post = vi.fn<(body: unknown) => Promise<Response>>();
const stored = new Map<string, string>();
beforeEach(() => {
  post.mockReset();
  stored.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  vi.stubGlobal('fetch', async (_path: string, init?: RequestInit) =>
    init?.method === 'POST' ? post(JSON.parse(String(init.body))) : Response.json({ asked: false }),
  );
  history.replaceState(null, '', '/paths/getting-started?step=2#tools');
  return () => vi.unstubAllGlobals();
});

async function ask() {
  document.body.innerHTML = `
    <button id="other">Next</button>
    ${block('consent-messages', ['consent.title', 'consent.text', 'consent.yes', 'consent.no', 'consent.thanksYes', 'consent.thanksNo'])}
    ${block('failure-messages', ['failure.offline', 'failure.session', 'failure.signIn', 'failure.other'])}`;
  await askOnce();
  const card = document.querySelector<HTMLElement>('.consent-ask')!;
  const [yes, no] = card.querySelectorAll('button');
  return { card, yes: yes!, no: no!, status: card.querySelector('[role="status"]')!, other: document.querySelector<HTMLButtonElement>('#other')! };
}

/** Holds the next answer until the test settles it. */
function hold() {
  const pending = Promise.withResolvers<Response>();
  post.mockReturnValueOnce(pending.promise);
  return pending;
}

it('starts with an empty status line and neither answer chosen', async () => {
  const { card, status, yes, no } = await ask();
  expect(status.textContent).toBe('');
  expect(card.contains(document.activeElement)).toBe(false);
  expect([yes.disabled, no.disabled]).toEqual([false, false]);
});

it.each([
  ['a server error', () => Promise.resolve(new Response('{}', { status: 500 }))],
  ['a dropped connection', () => Promise.reject(new TypeError('Failed to fetch'))],
])('%s says so in the same status line, and a second try saves one answer', async (_name, fail) => {
  const { card, yes, no, status } = await ask();
  post.mockImplementationOnce(fail);
  yes.click();
  await vi.waitFor(() => expect(status.textContent).toBe(t('failure.other')));
  expect(card.contains(status)).toBe(true);
  expect([yes.disabled, no.disabled]).toEqual([false, false]);
  expect(stored.size).toBe(0);

  const retry = hold();
  no.click();
  expect(status.textContent).toBe('');
  expect([yes.disabled, no.disabled]).toEqual([true, true]);
  yes.click(); // disabled: no extra answer
  retry.resolve(Response.json({}));
  await vi.waitFor(() => expect(card.textContent).toContain(t('consent.thanksNo')));
  expect(card.querySelectorAll('[role="status"]')).toHaveLength(1);
  expect([...stored]).toEqual([[ANSWERED, '1']]);
  expect(post.mock.calls).toEqual([[{ subscribed: true, method: 'question' }], [{ subscribed: false, method: 'question' }]]);
});

it('an ended session links to sign-in and back to this page', async () => {
  const { yes, no, status } = await ask();
  post.mockResolvedValueOnce(new Response('{}', { status: 401 }));
  no.click();
  await vi.waitFor(() => expect(status.textContent).toBe(`${t('failure.session')} ${t('failure.signIn')}`));
  expect(status.querySelector('a')!.getAttribute('href')).toBe('/sign-in?next=%2Fpaths%2Fgetting-started%3Fstep%3D2%23tools');
  expect([yes.disabled, no.disabled]).toEqual([false, false]);
  expect(stored.size).toBe(0);
});

it('an answer already given elsewhere still counts as answered', async () => {
  const { card, yes } = await ask();
  post.mockResolvedValueOnce(new Response('{}', { status: 409 }));
  yes.click();
  await vi.waitFor(() => expect(card.textContent).toContain(t('consent.thanksYes')));
  expect([...stored]).toEqual([[ANSWERED, '1']]);
});

it('returns focus to the pressed button when disabling it dropped focus', async () => {
  const { no, other, status } = await ask();
  const pending = hold();
  no.focus();
  no.click();
  // Browsers can drop focus from a disabled button to the page; jsdom doesn't, so do it by hand.
  other.focus();
  other.blur();
  expect(document.activeElement).toBe(document.body);
  pending.reject(new TypeError('Failed to fetch'));
  await vi.waitFor(() => expect(status.textContent).toBe(t('failure.other')));
  expect(document.activeElement).toBe(no);
});

it('leaves focus on a control chosen during the save', async () => {
  const { yes, other, status } = await ask();
  const pending = hold();
  yes.focus();
  yes.click();
  other.focus();
  pending.resolve(new Response('{}', { status: 500 }));
  await vi.waitFor(() => expect(status.textContent).toBe(t('failure.other')));
  expect(document.activeElement).toBe(other);
});

it('does not give focus to a button that never had it', async () => {
  const { yes, status } = await ask();
  post.mockResolvedValueOnce(new Response('{}', { status: 500 }));
  yes.click();
  await vi.waitFor(() => expect(status.textContent).toBe(t('failure.other')));
  expect(document.activeElement).toBe(document.body);
});
