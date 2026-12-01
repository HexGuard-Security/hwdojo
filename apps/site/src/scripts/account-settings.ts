import { fill, messages } from './session.ts';

/** /account: display name, Pass reminders, email change, data download and deletion. */
const s = messages<string>('account-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);

const post = (path: string, body: unknown) =>
  fetch(`/api/account${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const codeOf = async (res: Response) => ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '';
const say = (sel: string, text: string) => {
  const el = $<HTMLElement>(sel);
  if (el) el.textContent = text;
};

export async function start() {
  const res = await fetch('/api/account/settings', { credentials: 'same-origin' });
  if (!res.ok) return;
  const settings = (await res.json()) as { name: string; email: string; passReminders: boolean };

  // ---- Name and reminders ----
  const nameForm = $<HTMLFormElement>('[data-name-form]');
  const nameInput = $<HTMLInputElement>('#display-name');
  if (nameInput) nameInput.value = settings.name;
  nameForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const r = await post('/settings', { name: nameInput?.value ?? '' });
    if (r.ok) {
      const updated = (await r.json()) as { name: string };
      say('[data-name]', updated.name);
      say('[data-settings-status]', t('account.saved'));
      nameInput?.removeAttribute('aria-invalid');
    } else {
      nameInput?.setAttribute('aria-invalid', 'true');
      nameInput?.focus();
      say('[data-settings-status]', t('account.nameInvalid'));
    }
  });
  const reminders = $<HTMLInputElement>('#pass-reminders');
  if (reminders) {
    reminders.checked = settings.passReminders;
    reminders.disabled = false;
    reminders.addEventListener('change', async () => {
      const r = await post('/settings', { passReminders: reminders.checked });
      if (r.ok) say('[data-settings-status]', t(reminders.checked ? 'account.remindersOn' : 'account.remindersOff'));
      else reminders.checked = !reminders.checked;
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
    const r = await post('/email', { email });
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
    const r = await post('/email/confirm', { code: $<HTMLInputElement>('#email-code')?.value ?? '' });
    if (r.ok) {
      const { email } = (await r.json()) as { email: string };
      codeForm.hidden = true;
      emailForm?.reset();
      codeForm.reset();
      showEmail(email);
      say('[data-email]', email);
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
    const r = await post('/delete', { confirm: 'DELETE' });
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
