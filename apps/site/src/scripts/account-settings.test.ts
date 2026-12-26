// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const block = (id: string, keys: Parameters<typeof t>[0][]) =>
  `<script type="application/json" id="${id}">${JSON.stringify(Object.fromEntries(keys.map((k) => [k, t(k)])))}</script>`;

const SETTINGS = '/api/account/settings';
const MARKETING = '/api/account/marketing';
/** What the server has saved when the page opens. */
const saved = (path: string) =>
  Response.json(path === MARKETING ? { subscribed: false } : { name: 'Ada', fullName: null, email: 'ada@example.com', passReminders: true });

const load = vi.fn<(path: string) => Promise<Response>>();
const post = vi.fn<(path: string, body: unknown) => Promise<Response>>();
beforeEach(() => {
  load.mockReset().mockImplementation(async (path) => saved(path));
  post.mockReset();
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => (init?.method === 'POST' ? post(path, JSON.parse(String(init.body))) : load(path)));
  return () => vi.unstubAllGlobals();
});

describe.each([
  {
    id: 'pass-reminders',
    path: SETTINGS,
    before: true,
    body: (on: boolean) => ({ passReminders: on }),
    message: (on: boolean) => t(on ? 'account.remindersOn' : 'account.remindersOff'),
  },
  {
    id: 'marketing',
    path: MARKETING,
    before: false,
    body: (on: boolean) => ({ subscribed: on, method: 'settings' }),
    message: (on: boolean) => t(on ? 'account.marketingOn' : 'account.marketingOff'),
  },
])('#$id', ({ id, path, before, body, message }) => {
  function open() {
    vi.resetModules(); // the script reads its messages from the page when it loads
    document.body.innerHTML = `
      <button id="other">Next</button>
      <label for="${id}">Switch</label>
      <input id="${id}" type="checkbox" role="switch" disabled>
      <p role="status" data-notifications-status></p>
      ${block('account-messages', ['account.remindersOn', 'account.remindersOff', 'account.marketingOn', 'account.marketingOff'])}
      ${block('failure-messages', ['failure.offline', 'failure.session', 'failure.signIn', 'failure.other'])}`;
    return {
      started: import('./account-settings.ts').then((m) => m.start()),
      toggle: document.querySelector('input')!,
      label: document.querySelector('label')!,
      other: document.querySelector('button')!,
      status: document.querySelector('[data-notifications-status]')!,
    };
  }

  /** Opens the page, then focuses and presses the switch, holding the save open until the test settles it. */
  async function press() {
    const page = open();
    await page.started;
    const pending = Promise.withResolvers<Response>();
    post.mockReturnValueOnce(pending.promise);
    page.toggle.focus();
    page.toggle.click();
    return { ...page, pending, settled: () => vi.waitFor(() => expect(page.toggle.hasAttribute('aria-disabled')).toBe(false)) };
  }

  it('stays natively disabled until its saved setting has loaded', async () => {
    const pending = Promise.withResolvers<Response>();
    load.mockImplementation(async (p) => (p === path ? pending.promise : saved(p)));
    const { started, toggle } = open();
    await vi.waitFor(() => expect(load).toHaveBeenCalledWith(path));
    expect(toggle.disabled).toBe(true);
    pending.resolve(saved(path));
    await started;
    expect(toggle.disabled).toBe(false);
    expect(toggle.checked).toBe(before);
  });

  it('keeps focus and ignores more presses while saving, then keeps the new value', async () => {
    const { toggle, label, status, pending, settled } = await press();
    expect(toggle.disabled).toBe(false);
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(toggle);
    toggle.click();
    label.click();
    expect(toggle.checked).toBe(!before);
    expect(post.mock.calls).toEqual([[path, body(!before)]]);

    pending.resolve(Response.json({}));
    await settled();
    expect(status.textContent).toBe(message(!before));
    expect(toggle.checked).toBe(!before);
    expect(document.activeElement).toBe(toggle);

    // Usable again: the next press sends the opposite value.
    post.mockResolvedValueOnce(Response.json({}));
    toggle.click();
    await vi.waitFor(() => expect(status.textContent).toBe(message(before)));
    expect(post.mock.calls).toEqual([[path, body(!before)], [path, body(before)]]);
  });

  it.each([
    ['a server error', () => Promise.resolve(new Response('{}', { status: 500 })), t('failure.other')],
    ['a dropped connection', () => Promise.reject(new TypeError('Failed to fetch')), t('failure.offline')],
    ['an ended session', () => Promise.resolve(new Response('{}', { status: 401 })), `${t('failure.session')} ${t('failure.signIn')}`],
    ['a refused request', () => Promise.resolve(new Response('{}', { status: 400 })), ''],
  ])('%s puts the old value back and the switch can be tried again', async (_name, answer, text) => {
    const { toggle, status, pending, settled } = await press();
    toggle.click();
    pending.resolve(answer());
    await settled();
    expect(status.textContent).toBe(text);
    expect(toggle.checked).toBe(before);
    expect(document.activeElement).toBe(toggle);
    expect(post).toHaveBeenCalledTimes(1);

    post.mockResolvedValueOnce(Response.json({}));
    toggle.click();
    await vi.waitFor(() => expect(status.textContent).toBe(message(!before)));
    expect(toggle.checked).toBe(!before);
  });

  it.each([200, 500])('leaves focus where the Learner moved it during the save (%i)', async (code) => {
    const { toggle, other, pending, settled } = await press();
    other.focus();
    pending.resolve(new Response('{}', { status: code }));
    await settled();
    expect(toggle.checked).toBe(code === 200 ? !before : before);
    expect(document.activeElement).toBe(other);
  });
});
