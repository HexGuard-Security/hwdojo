import { authClient, safeNext } from './auth-client.ts';
import { fill, messages } from './session.ts';

type MessageKey =
  | 'signIn.working'
  | 'signIn.codeSent'
  | 'signIn.error.generic'
  | 'signIn.error.code'
  | 'signIn.error.turnstile'
  | 'signIn.error.tooMany'
  | 'signIn.error.disabled'
  | 'signIn.error.oauth'
  | 'signIn.error.twoStep'
  | 'signIn.error.locked';
const strings = messages<MessageKey>('sign-in-messages');
const t = (key: MessageKey, values: Record<string, string> = {}) => fill(strings[key] ?? '', values);

declare global {
  interface Window {
    turnstile?: { getResponse(el?: Element): string | undefined; reset(el?: Element): void };
  }
}

const params = new URLSearchParams(location.search);
const next = safeNext(params.get('next'));
const status = document.querySelector<HTMLElement>('[data-status]');
const emailForm = document.querySelector<HTMLFormElement>('form[data-step="email"]');
const codeForm = document.querySelector<HTMLFormElement>('form[data-step="code"]');
const emailInput = document.querySelector<HTMLInputElement>('#email');
const codeInput = document.querySelector<HTMLInputElement>('#code');
const widget = document.querySelector('.cf-turnstile') ?? undefined;
const twoStepForm = document.querySelector<HTMLFormElement>('form[data-step="two-step"]');
const twoStepInput = document.querySelector<HTMLInputElement>('#two-step-code');
let email = '';

const say = (key: MessageKey | null, values?: Record<string, string>) => {
  if (status) status.textContent = key ? t(key, values) : '';
};

function busy(form: HTMLFormElement, on: boolean) {
  for (const b of form.querySelectorAll('button')) b.disabled = on;
  form.setAttribute('aria-busy', String(on));
}

function errorKey(code: string | undefined, status: number): MessageKey {
  if (code === 'BANNED_USER') return 'signIn.error.disabled';
  if (code === 'TURNSTILE_FAILED') return 'signIn.error.turnstile';
  if (code === 'TOO_MANY_CODES' || status === 429) return 'signIn.error.tooMany';
  return 'signIn.error.generic';
}

/**
 * Two-step sign-in: after the email code or Google/GitHub, an Account with an authenticator has a
 * pending session; this step asks for the app's code (or a backup code) before going on.
 */
async function twoStepPending(): Promise<boolean> {
  const res = await fetch('/api/account/mfa/challenge', { credentials: 'same-origin' }).catch(() => null);
  return res?.ok ? ((await res.json()) as { pending: boolean }).pending : false;
}
function showTwoStep() {
  for (const el of document.querySelectorAll<HTMLElement>('form[data-step="email"], form[data-step="code"], .providers, .divider')) el.hidden = true;
  if (twoStepForm) twoStepForm.hidden = false;
  twoStepInput?.focus();
}
void twoStepPending().then((pending) => pending && showTwoStep());

twoStepForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const code = twoStepInput?.value.trim() ?? '';
  if (code.length < 6) {
    say('signIn.error.twoStep');
    return;
  }
  busy(twoStepForm, true);
  say('signIn.working');
  const res = await fetch('/api/account/mfa/challenge', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) }).catch(() => null);
  busy(twoStepForm, false);
  if (res?.ok) {
    location.assign(next);
    return;
  }
  say(res?.status === 429 ? 'signIn.error.locked' : res && res.status < 500 ? 'signIn.error.twoStep' : 'signIn.error.generic');
  twoStepInput?.select();
});
twoStepForm?.querySelector('[data-two-step-cancel]')?.addEventListener('click', async () => {
  await authClient.signOut().catch(() => null);
  location.assign(`/sign-in?next=${encodeURIComponent(next)}`);
});

if (params.get('error')) say(params.get('error') === 'banned' ? 'signIn.error.disabled' : 'signIn.error.oauth');

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-provider]')) {
  button.addEventListener('click', async () => {
    const provider = button.dataset.provider as 'google' | 'github';
    button.disabled = true;
    const { error } = await authClient.signIn.social({
      provider,
      callbackURL: next,
      errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`,
    });
    if (error) {
      button.disabled = false;
      say('signIn.error.oauth');
    }
  });
}

emailForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!emailInput?.checkValidity()) {
    emailInput?.reportValidity();
    return;
  }
  email = emailInput.value.trim();
  busy(emailForm, true);
  say('signIn.working');
  const token = window.turnstile?.getResponse(widget) ?? '';
  const res = await fetch('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-turnstile-token': token },
    body: JSON.stringify({ email, type: 'sign-in' }),
  });
  busy(emailForm, false);
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { code?: string };
    say(errorKey(body.code, res.status));
    if (widget) window.turnstile?.reset(widget);
    return;
  }
  say(null);
  emailForm.hidden = true;
  if (codeForm) {
    codeForm.hidden = false;
    const sent = codeForm.querySelector('[data-code-sent]');
    if (sent) sent.textContent = t('signIn.codeSent', { email });
  }
  codeInput?.focus();
});

codeForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const otp = codeInput?.value.replace(/\D/g, '') ?? '';
  if (otp.length !== 6) {
    say('signIn.error.code');
    return;
  }
  busy(codeForm, true);
  say('signIn.working');
  const { error } = await authClient.signIn.emailOtp({ email, otp });
  busy(codeForm, false);
  if (error) {
    say(error.code === 'BANNED_USER' ? 'signIn.error.disabled' : 'signIn.error.code');
    return;
  }
  if (await twoStepPending()) {
    say(null);
    showTwoStep();
    return;
  }
  location.assign(next);
});

codeForm?.querySelector('[data-restart]')?.addEventListener('click', () => {
  codeForm.hidden = true;
  if (emailForm) emailForm.hidden = false;
  if (codeInput) codeInput.value = '';
  say(null);
  emailInput?.focus();
});
