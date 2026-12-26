import { failureOf, showFailure } from './failure.ts';
import { fill, messages } from './session.ts';

/** /account: display name, Pass reminders, email change, data download and deletion. */
const s = messages<string>('account-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);

const codeOf = async (res: Response) => ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '';
/**
 * Posts an Account change. Resolves to the response when the form explains the answer itself:
 * success, a 4xx such as a wrong code, or deletion's recent sign-in check. Otherwise (offline,
 * session ended, anything else) the failure is shown in `statusSel`, next to the control, and it
 * resolves to null. Typed values are never cleared on failure.
 */
const post = async (path: string, body: unknown, statusSel: string): Promise<Response | null> => {
  try {
    const res = await fetch(`/api/account${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.status < 500 && (res.status !== 401 || (await codeOf(res.clone())) === 'RECENT_SIGN_IN_REQUIRED')) return res;
    showFailure($<HTMLElement>(statusSel), failureOf(res));
  } catch (problem) {
    showFailure($<HTMLElement>(statusSel), failureOf(problem));
  }
  return null;
};
const say = (sel: string, text: string) => {
  const el = $<HTMLElement>(sel);
  if (!el) return;
  el.textContent = text;
  delete el.dataset.failure;
};

/**
 * Saves a notification switch each time it changes; `save` resolves to whether the new value was kept.
 * Native disabled can drop keyboard focus, so while a save is pending the switch is only aria-disabled
 * and ignores presses. A failed save puts the old value back.
 */
const saveOnChange = (input: HTMLInputElement, save: (on: boolean) => Promise<boolean>) => {
  // Mouse, touch, Space and the label all arrive as a click; cancelling it leaves the value alone.
  input.addEventListener('click', (event) => {
    if (input.getAttribute('aria-disabled') === 'true') event.preventDefault();
  });
  input.addEventListener('change', async () => {
    const on = input.checked;
    input.setAttribute('aria-disabled', 'true');
    let saved = false;
    try {
      saved = await save(on);
    } finally {
      if (!saved) input.checked = !on;
      input.removeAttribute('aria-disabled');
    }
  });
};

export async function start() {
  const res = await fetch('/api/account/settings', { credentials: 'same-origin' }).catch(() => null);
  if (!res?.ok) {
    say('[data-settings-status]', t('account.settingsFailed'));
    return;
  }
  const settings = (await res.json()) as { name: string; fullName: string | null; email: string; passReminders: boolean };

  // ---- Name and reminders ----
  const nameForm = $<HTMLFormElement>('[data-name-form]');
  const nameInput = $<HTMLInputElement>('#display-name');
  if (nameInput) nameInput.value = settings.name;
  nameForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const r = await post('/settings', { name: nameInput?.value ?? '' }, '[data-settings-status]');
    if (!r) return;
    if (r.ok) {
      const updated = (await r.json()) as { name: string };
      window.dispatchEvent(new CustomEvent('account-identity', { detail: { name: updated.name } }));
      say('[data-settings-status]', t('account.saved'));
      nameInput?.removeAttribute('aria-invalid');
    } else {
      nameInput?.setAttribute('aria-invalid', 'true');
      nameInput?.focus();
      say('[data-settings-status]', t('account.nameInvalid'));
    }
  });
  // ---- Full name, for certificates ----
  const fullForm = $<HTMLFormElement>('[data-fullname-form]');
  const fullInput = $<HTMLInputElement>('#full-name');
  if (fullInput) fullInput.value = settings.fullName ?? '';
  fullForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const r = await post('/settings', { fullName: fullInput?.value.trim() || null }, '[data-fullname-status]');
    if (!r) return;
    if (r.ok) {
      say('[data-fullname-status]', t('account.saved'));
      fullInput?.removeAttribute('aria-invalid');
    } else {
      fullInput?.setAttribute('aria-invalid', 'true');
      fullInput?.focus();
      say('[data-fullname-status]', t('account.fullNameInvalid'));
    }
  });
  for (const el of fullForm?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button') ?? []) el.disabled = false;

  const reminders = $<HTMLInputElement>('#pass-reminders');
  if (reminders) {
    reminders.checked = settings.passReminders;
    reminders.disabled = false;
    saveOnChange(reminders, async (on) => {
      const r = await post('/settings', { passReminders: on }, '[data-notifications-status]');
      if (!r?.ok) return false;
      say('[data-notifications-status]', t(on ? 'account.remindersOn' : 'account.remindersOff'));
      return true;
    });
  }
  // Product news and new Labs (#169): off until the Learner turns it on; each change is recorded.
  const marketing = $<HTMLInputElement>('#marketing');
  if (marketing) {
    const m = await fetch('/api/account/marketing', { credentials: 'same-origin' }).catch(() => null);
    if (m?.ok) {
      marketing.checked = ((await m.json()) as { subscribed: boolean }).subscribed;
      marketing.disabled = false;
    } else say('[data-notifications-status]', t('account.settingsFailed'));
    saveOnChange(marketing, async (on) => {
      const r = await post('/marketing', { subscribed: on, method: 'settings' }, '[data-notifications-status]');
      if (!r?.ok) return false;
      say('[data-notifications-status]', t(on ? 'account.marketingOn' : 'account.marketingOff'));
      return true;
    });
  }
  for (const el of nameForm?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button') ?? []) el.disabled = false;

  // ---- Email address ----
  const showEmail = (email: string) => say('[data-email-current]', t('account.emailCurrent', { email }));
  showEmail(settings.email);
  const emailForm = $<HTMLFormElement>('[data-email-form]');
  const codeForm = $<HTMLFormElement>('[data-email-code-form]');
  emailForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = $<HTMLInputElement>('#new-email')?.value.trim() ?? '';
    const r = await post('/email', { email }, '[data-email-status]');
    if (!r) return;
    if (r.ok) {
      if (codeForm) codeForm.hidden = false;
      say('[data-email-status]', t('account.emailCodeSent', { email: email.toLowerCase() }));
      $<HTMLInputElement>('#email-code')?.focus();
    } else {
      say('[data-email-status]', s[`account.emailError.${await codeOf(r)}`] ?? t('account.emailError.BAD_REQUEST'));
    }
  });
  codeForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const r = await post('/email/confirm', { code: $<HTMLInputElement>('#email-code')?.value ?? '' }, '[data-email-status]');
    if (!r) return;
    if (r.ok) {
      const { email } = (await r.json()) as { email: string };
      codeForm.hidden = true;
      emailForm?.reset();
      codeForm.reset();
      showEmail(email);
      window.dispatchEvent(new CustomEvent('account-identity', { detail: { email } }));
      say('[data-email-status]', t('account.emailChanged', { email }));
    } else {
      say('[data-email-status]', s[`account.emailError.${await codeOf(r)}`] ?? t('account.emailError.WRONG_CODE'));
    }
  });
  for (const el of emailForm?.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button') ?? []) el.disabled = false;

  // ---- Deletion ----
  const dialog = $<HTMLDialogElement>('[data-delete-dialog]');
  const typed = $<HTMLInputElement>('#delete-confirm');
  const confirmButton = $<HTMLButtonElement>('[data-delete-confirm]');
  typed?.addEventListener('input', () => {
    if (confirmButton) confirmButton.disabled = typed.value.trim().toUpperCase() !== 'DELETE';
  });
  const openDelete = $<HTMLButtonElement>('[data-delete-open]');
  openDelete?.addEventListener('click', () => {
    if (typed) typed.value = '';
    if (confirmButton) confirmButton.disabled = true;
    dialog?.showModal();
  });
  if (openDelete) openDelete.disabled = false;
  dialog?.addEventListener('close', async () => {
    if (dialog.returnValue !== 'confirm') return;
    const r = await post('/delete', { confirm: 'DELETE' }, '[data-delete-status]');
    if (!r) return;
    if (r.ok) {
      location.assign('/account-deleted');
      return;
    }
    const code = await codeOf(r);
    const status = $<HTMLElement>('[data-delete-status]');
    if (!status) return;
    status.textContent = code === 'RECENT_SIGN_IN_REQUIRED' ? t('account.deleteFresh') : code === 'LAST_ADMIN' ? t('account.deleteLastAdmin') : t('account.deleteError');
    if (code === 'RECENT_SIGN_IN_REQUIRED') {
      const a = Object.assign(document.createElement('a'), { className: 'button', href: `/sign-in?next=${encodeURIComponent('/account#delete')}`, textContent: t('account.signInAgain') });
      status.append(' ', a);
    }
  });
}
