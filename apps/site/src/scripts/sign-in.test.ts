// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

// The real page script and the real Better Auth client, on the parts of sign-in.astro they use.
// Only the network and the address bar are stand-ins; e2e/sign-in.spec.ts covers the whole page.
const keys = ['signIn.working', 'signIn.codeSent', 'signIn.error.generic', 'signIn.error.code', 'signIn.error.turnstile', 'signIn.error.tooMany', 'signIn.error.disabled', 'signIn.error.oauth'] as const;
const page = `
  <p data-status></p>
  <button data-provider="github"></button>
  <form data-step="email" novalidate><input id="email" type="email" required /><div class="cf-turnstile"></div><button type="submit"></button></form>
  <form data-step="code" hidden novalidate><p data-code-sent></p><input id="code" /><button type="submit"></button><button type="button" data-restart></button></form>
  <form data-step="two-step" hidden novalidate><input id="two-step-code" /><button type="submit"></button></form>
  <form data-step="terms" hidden novalidate><button type="submit"></button></form>
  <script type="application/json" id="sign-in-messages">${JSON.stringify(Object.fromEntries(keys.map((k) => [k, t(k, { email: '{email}' })])))}</script>`;

const SEND = '/api/auth/email-otp/send-verification-otp';
const CODE = '/api/auth/sign-in/email-otp';
const SOCIAL = '/api/auth/sign-in/social';
const user = { id: 'u', name: 'Ada', email: 'ada@example.com' };

type Answer = 'dropped' | { status: number; body: unknown };
/** What the server answers next, by path; the last answer for a path repeats. A promise keeps the request waiting. */
let answers: Record<string, (Answer | Promise<Answer>)[]>;
/** The path of each request sent. */
let requests: string[];
/** The body of the last request to each path. */
let bodies: Record<string, unknown>;
const assign = vi.fn();
const reset = vi.fn();
let listening: MockInstance<typeof window.addEventListener>;

const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector) as T;
const form = (step: string) => el<HTMLFormElement>(`form[data-step="${step}"]`);
const button = (step: string) => el<HTMLButtonElement>(`form[data-step="${step}"] button[type="submit"]`);
const submit = (step: string) => form(step).dispatchEvent(new Event('submit', { cancelable: true }));
const says = (text: string) => vi.waitFor(() => expect(el('[data-status]').textContent).toBe(text));

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  document.body.innerHTML = page;
  requests = [];
  bodies = {};
  answers = {
    [SEND]: [{ status: 200, body: { success: true } }],
    [CODE]: [{ status: 200, body: { token: 't', user } }],
    '/api/account/mfa/challenge': [{ status: 200, body: { pending: false } }],
    '/api/auth/get-session': [{ status: 200, body: { user } }],
  };
  vi.stubGlobal('location', { origin: 'http://localhost', href: 'http://localhost/sign-in?next=%2Fpaths', pathname: '/sign-in', search: '?next=%2Fpaths', assign });
  vi.stubGlobal('turnstile', { getResponse: () => 'token', reset });
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input, 'http://localhost');
    requests.push(pathname);
    bodies[pathname] = init?.body;
    const queue = answers[pathname] ?? [];
    const answer = await (queue.length > 1 ? queue.shift() : queue[0]);
    if (!answer) throw new Error(`unexpected request: ${pathname}`);
    if (answer === 'dropped') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } });
  });
  listening = vi.spyOn(window, 'addEventListener');
  await import('./sign-in.ts');
});

// The window outlives each test: without this, scripts imported by earlier tests would still answer its events.
afterEach(() => {
  for (const [type, listener, options] of listening.mock.calls) {
    // The spy's types know only the last overload in scope, which can be a worker's, without 'pageshow'.
    if ((type as string) === 'pageshow') window.removeEventListener(type, listener, options);
  }
  listening.mockRestore();
});

async function askForCode() {
  el<HTMLInputElement>('#email').value = user.email;
  submit('email');
  await vi.waitFor(() => expect(form('code').hidden).toBe(false));
  el<HTMLInputElement>('#code').value = '123456';
}

describe('asking for an email code', () => {
  it('can be retried after the connection drops, with the address kept', async () => {
    answers[SEND]?.unshift('dropped');
    el<HTMLInputElement>('#email').value = user.email;
    submit('email');
    expect(button('email').disabled).toBe(true);
    await says(t('signIn.error.generic'));
    expect(button('email').disabled).toBe(false);
    expect(el<HTMLInputElement>('#email').value).toBe(user.email);
    expect(reset).toHaveBeenCalledOnce();

    submit('email');
    await vi.waitFor(() => expect(form('code').hidden).toBe(false));
    expect(el('[data-code-sent]').textContent).toBe(t('signIn.codeSent', { email: user.email }));
  });
});

describe('choosing a different email', () => {
  const other = 'grace@example.com';
  /** Each request for a code that reached the server: its address and its token. */
  let sent: { email: string; token: string }[];
  /** The widget's current token; empty while a check is running. */
  let token: string;
  /** Whether the email form was showing at each reset. */
  let showing: boolean[];
  let finishCheck: () => void;

  beforeEach(() => {
    sent = [];
    showing = [];
    let checks = 1;
    token = 'token-1';
    finishCheck = () => {
      // Only a reset starts a check, so without one the old token stays.
      if (!token) token = `token-${++checks}`;
    };
    // Like the real widget, it keeps returning the same token until it is reset and a new check finishes.
    vi.stubGlobal('turnstile', {
      getResponse: () => token || undefined,
      reset: () => {
        token = '';
        showing.push(!form('email').hidden);
      },
    });
    // Like the real server, it accepts each token once.
    const seen = new Set<string>();
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      if (input !== SEND) return answer(input, init);
      const used = new Headers(init?.headers).get('x-turnstile-token') ?? '';
      sent.push({ email: (JSON.parse(String(init?.body)) as { email: string }).email, token: used });
      if (!used || seen.has(used)) return new Response(JSON.stringify({ code: 'TURNSTILE_FAILED' }), { status: 403 });
      seen.add(used);
      return answer(input, init);
    });
  });

  async function chooseAnother() {
    await askForCode();
    el('[data-restart]').click();
    expect(form('email').hidden).toBe(false);
    expect(form('code').hidden).toBe(true);
    expect(document.activeElement).toBe(el('#email'));
    el<HTMLInputElement>('#email').value = other;
  }

  it('sends a new token with the next request', async () => {
    await chooseAnother();
    finishCheck();
    submit('email');
    await vi.waitFor(() => expect(form('code').hidden).toBe(false));
    expect(sent).toEqual([{ email: user.email, token: 'token-1' }, { email: other, token: 'token-2' }]);
    expect(el('[data-code-sent]').textContent).toBe(t('signIn.codeSent', { email: other }));
    expect(showing).toEqual([true]);
  });

  it('can be retried when the new check hasn’t finished, with the address kept', async () => {
    await chooseAnother();
    submit('email');
    await says(t('signIn.error.turnstile'));
    expect(button('email').disabled).toBe(false);
    expect(el<HTMLInputElement>('#email').value).toBe(other);

    finishCheck();
    submit('email');
    await vi.waitFor(() => expect(form('code').hidden).toBe(false));
    expect(sent.map((request) => request.token)).toEqual(['token-1', '', 'token-2']);
  });

  it('works on a page without the widget', async () => {
    vi.resetModules();
    document.body.innerHTML = page;
    el('.cf-turnstile').remove();
    vi.stubGlobal('turnstile', undefined);
    // Without a site key the server doesn't check tokens.
    vi.stubGlobal('fetch', async (input: string) =>
      new Response(JSON.stringify(input === SEND ? { success: true } : { pending: false }), { status: 200 }));
    await import('./sign-in.ts');
    await chooseAnother();
    submit('email');
    await vi.waitFor(() => expect(el('[data-code-sent]').textContent).toBe(t('signIn.codeSent', { email: other })));
  });
});

describe('signing in with the code', () => {
  it.each<[string, Answer, (typeof keys)[number]]>([
    ['a dropped connection', 'dropped', 'signIn.error.generic'],
    ['a server failure', { status: 500, body: {} }, 'signIn.error.generic'],
    ['too many requests', { status: 429, body: {} }, 'signIn.error.tooMany'],
    ['a disabled Account', { status: 403, body: { code: 'BANNED_USER' } }, 'signIn.error.disabled'],
    ['a wrong code', { status: 400, body: { code: 'INVALID_OTP' } }, 'signIn.error.code'],
  ])('says what happened after %s, keeps the code and can be retried', async (_, answer, key) => {
    answers[CODE]?.unshift(answer);
    await askForCode();
    submit('code');
    expect(button('code').disabled).toBe(true);
    await says(t(key));
    expect(button('code').disabled).toBe(false);
    expect(el<HTMLInputElement>('#code').value).toBe('123456');
    expect(assign).not.toHaveBeenCalled();

    submit('code');
    await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith('/paths'));
  });

  it.each([' 123456', '123 456', '123456 '])('accepts the code with stray spaces: "%s"', async (typed) => {
    await askForCode();
    el<HTMLInputElement>('#code').value = typed;
    submit('code');
    await vi.waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith('/paths'));
    expect(JSON.parse(String(bodies[CODE]))).toEqual({ email: user.email, otp: '123456' });
  });

  it.each(['1234567', '123 4567', '12345'])('refuses "%s" without asking the server', async (typed) => {
    await askForCode();
    el<HTMLInputElement>('#code').value = typed;
    submit('code');
    await says(t('signIn.error.code'));
    expect(requests).not.toContain(CODE);
    expect(button('code').disabled).toBe(false);
  });

  it('still asks for the second step when the Account has one', async () => {
    await askForCode();
    answers['/api/account/mfa/challenge'] = [{ status: 200, body: { pending: true } }];
    submit('code');
    await vi.waitFor(() => expect(form('two-step').hidden).toBe(false));
    expect(assign).not.toHaveBeenCalled();
  });

  it('still asks for the Terms when the Account hasn’t accepted them', async () => {
    await askForCode();
    answers['/api/auth/get-session'] = [{ status: 200, body: { user: { ...user, termsVersion: null } } }];
    submit('code');
    await vi.waitFor(() => expect(form('terms').hidden).toBe(false));
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('signing in with a provider', () => {
  const GITHUB = 'https://github.com/login/oauth/authorize';
  const github = () => el<HTMLButtonElement>('[data-provider="github"]');
  // jsdom has no PageTransitionEvent.
  const pageshow = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

  /** Keeps the first two provider requests waiting until the test answers them. */
  function holdRequests() {
    const first = Promise.withResolvers<Answer>();
    const second = Promise.withResolvers<Answer>();
    answers[SOCIAL] = [first.promise, second.promise];
    return [first.resolve, second.resolve] as const;
  }
  const sent = (count: number) => vi.waitFor(() => expect(requests.filter((path) => path === SOCIAL)).toHaveLength(count));
  /** Long enough for the script to have handled an answer that should change nothing. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('can be retried after the connection drops', async () => {
    answers[SOCIAL] = ['dropped'];
    github().click();
    expect(github().disabled).toBe(true);
    await says(t('signIn.error.oauth'));
    expect(github().disabled).toBe(false);
  });

  it('can be used again when Back restores the page', async () => {
    const [answerFirst] = holdRequests();
    github().click();
    await sent(1);
    answerFirst({ status: 200, body: { url: GITHUB, redirect: true } });
    await vi.waitFor(() => expect(location.href).toBe(GITHUB));
    await settle();
    expect(github().disabled).toBe(true);

    pageshow(true);
    expect(github().disabled).toBe(false);
    github().click();
    expect(github().disabled).toBe(true);
    await sent(2);
  });

  it('is left alone when the page is shown without being restored', async () => {
    const [answerFirst] = holdRequests();
    github().click();
    await sent(1);
    el('[data-status]').textContent = t('signIn.working');
    pageshow(false);
    expect(github().disabled).toBe(true);
    expect(el('[data-status]').textContent).toBe(t('signIn.working'));

    // The request is still current, so its failure is still reported.
    answerFirst('dropped');
    await says(t('signIn.error.oauth'));
    expect(github().disabled).toBe(false);
  });

  it('ignores a request from before the page was restored', async () => {
    const [answerFirst] = holdRequests();
    github().click();
    await sent(1);
    pageshow(true);
    answerFirst('dropped');
    await settle();
    expect(el('[data-status]').textContent).toBe('');
    expect(github().disabled).toBe(false);
  });

  it('keeps the button disabled for the new request when an older one fails late', async () => {
    const [answerFirst, answerSecond] = holdRequests();
    github().click();
    await sent(1);
    pageshow(true);
    github().click();
    await sent(2);
    answerFirst('dropped');
    await settle();
    expect(el('[data-status]').textContent).toBe('');
    expect(github().disabled).toBe(true);

    answerSecond('dropped');
    await says(t('signIn.error.oauth'));
    expect(github().disabled).toBe(false);
  });

  it('clears only a leftover working message, and keeps the forms as they were', async () => {
    await askForCode();
    el('[data-status]').textContent = t('signIn.working');
    pageshow(true);
    expect(el('[data-status]').textContent).toBe('');
    expect(form('email').hidden).toBe(true);
    expect(form('code').hidden).toBe(false);
    expect(el<HTMLInputElement>('#email').value).toBe(user.email);
    expect(el<HTMLInputElement>('#code').value).toBe('123456');

    el('[data-status]').textContent = t('signIn.error.code');
    pageshow(true);
    expect(el('[data-status]').textContent).toBe(t('signIn.error.code'));
  });
});
