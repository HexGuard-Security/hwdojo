import { authClient, safeNext } from './auth-client.ts';
import { fill, lookupSession, messages } from './session.ts';
import { codeError, signInError } from './sign-in-error.ts';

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
  | 'signIn.error.locked'
  | 'signIn.error.termsChanged'
  | 'account.deleteError'
  | 'account.deleteFresh'
  | 'account.deleteLastAdmin';
const strings = messages<MessageKey>('sign-in-messages');
const t = (key: MessageKey, values: Record<string, string> = {}) => fill(strings[key] ?? '', values);

declare global {
  interface Window {
    turnstile?: { getResponse(el?: Element): string | undefined; reset(el?: Element): void };
  }
}

const params = new URLSearchParams(location.search);
const next = safeNext(params.get('next') ?? '/my-dojo');
const status = document.querySelector<HTMLElement>('[data-status]');
const emailForm = document.querySelector<HTMLFormElement>('form[data-step="email"]');
const codeForm = document.querySelector<HTMLFormElement>('form[data-step="code"]');
const emailInput = document.querySelector<HTMLInputElement>('#email');
const codeInput = document.querySelector<HTMLInputElement>('#code');
const widget = document.querySelector('.cf-turnstile') ?? undefined;
const twoStepForm = document.querySelector<HTMLFormElement>('form[data-step="two-step"]');
const twoStepInput = document.querySelector<HTMLInputElement>('#two-step-code');
const termsForm = document.querySelector<HTMLFormElement>('form[data-step="terms"]');
const termsDeleteForm = document.querySelector<HTMLFormElement>('form[data-step="terms-delete"]');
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
/**
 * HWDOJO's Terms (plan 2): an Account made on hw101.me hasn't accepted them. After signing in (or when
 * a page sends it here with ?step=terms) it accepts them before going on; until then it is signed out.
 */
async function needsTerms(): Promise<boolean> {
  return (await lookupSession()).kind === 'terms';
}
function showTerms() {
  for (const el of document.querySelectorAll<HTMLElement>('form[data-step], .providers, .divider, .legal')) el.hidden = true;
  if (termsForm) termsForm.hidden = false;
  if (termsDeleteForm) termsDeleteForm.hidden = false;
  termsForm?.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
}
// Not accepting: the Account can still be deleted from here (its data downloaded first, if wanted).
termsDeleteForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const typed = termsDeleteForm.querySelector<HTMLInputElement>('[name="confirm"]')?.value.trim() ?? '';
  if (typed !== 'DELETE') {
    termsDeleteForm.querySelector<HTMLInputElement>('[name="confirm"]')?.focus();
    return;
  }
  busy(termsDeleteForm, true);
  const res = await fetch('/api/account/delete', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: 'DELETE' }) }).catch(() => null);
  busy(termsDeleteForm, false);
  if (res?.ok) {
    location.assign('/account-deleted');
    return;
  }
  const code = res ? ((await res.json().catch(() => ({}))) as { code?: string }).code : undefined;
  say(code === 'RECENT_SIGN_IN_REQUIRED' ? 'account.deleteFresh' : code === 'LAST_ADMIN' ? 'account.deleteLastAdmin' : 'account.deleteError');
});
/** Where to go once signed in: the Terms step first when the Account needs it. */
async function finish() {
  if (await needsTerms()) {
    say(null);
    showTerms();
    return;
  }
  location.assign(next);
}
termsForm?.addEventListener('submit', async (event) => {
  event.preventDefault();
  busy(termsForm, true);
  say('signIn.working');
  const current = await fetch('/api/account/terms', { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<{ version: string }>) : null))
    .catch(() => null);
  const res = current
    ? await fetch('/api/account/terms', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version: current.version }) }).catch(() => null)
    : null;
  busy(termsForm, false);
  if (res?.ok) {
    location.assign(next);
    return;
  }
  say(res?.status === 409 ? 'signIn.error.termsChanged' : 'signIn.error.generic');
});
termsForm?.querySelector('[data-terms-cancel]')?.addEventListener('click', async () => {
  await authClient.signOut().catch(() => null);
  location.assign('/');
});

void twoStepPending().then(async (pending) => {
  if (pending) showTwoStep();
  else if (params.get('step') === 'terms' && (await needsTerms())) showTerms();
});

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
    await finish();
    return;
  }
  say(res?.status === 429 ? 'signIn.error.locked' : res && res.status < 500 ? 'signIn.error.twoStep' : 'signIn.error.generic');
  twoStepInput?.select();
});
twoStepForm?.querySelector('[data-two-step-cancel]')?.addEventListener('click', async () => {
  await authClient.signOut().catch(() => null);
  location.assign(`/sign-in?next=${encodeURIComponent(next)}`);
});

const failed = signInError(location.search);
if (failed) say(failed);

const providerButtons = document.querySelectorAll<HTMLButtonElement>('[data-provider]');
/** How many times Back has restored this page: a provider request from before the last one is out of date. */
let restores = 0;
for (const button of providerButtons) {
  button.addEventListener('click', async () => {
    const provider = button.dataset.provider as 'google' | 'github';
    const startedAt = restores;
    button.disabled = true;
    const { error } = await authClient.signIn.social({
      provider,
      callbackURL: next,
      errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`,
    }).catch(() => ({ error: true }));
    if (error && startedAt === restores) {
      button.disabled = false;
      say('signIn.error.oauth');
    }
  });
}
window.addEventListener('pageshow', (event) => {
  // Back can restore this page as it was left, with the button that led to Google or GitHub still disabled.
  if (!event.persisted) return;
  restores++;
  for (const button of providerButtons) button.disabled = false;
  if (status?.textContent === t('signIn.working')) say(null);
});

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
  }).catch(() => null);
  busy(emailForm, false);
  if (!res?.ok) {
    const code = res ? ((await res.json().catch(() => ({}))) as { code?: string }).code : undefined;
    say(errorKey(code, res?.status ?? 0));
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
  // The client returns the server's refusals but throws when the connection drops: no status then.
  const { error } = await authClient.signIn.emailOtp({ email, otp }).catch(() => ({ error: { code: undefined, status: undefined } }));
  busy(codeForm, false);
  if (error) {
    say(codeError(error));
    return;
  }
  if (await twoStepPending()) {
    say(null);
    showTwoStep();
    return;
  }
  await finish();
});

codeForm?.querySelector('[data-restart]')?.addEventListener('click', () => {
  codeForm.hidden = true;
  if (emailForm) emailForm.hidden = false;
  if (codeInput) codeInput.value = '';
  say(null);
  emailInput?.focus();
  // The last request used up the check's token. Start a new check now that the widget is showing again.
  if (widget) window.turnstile?.reset(widget);
});
