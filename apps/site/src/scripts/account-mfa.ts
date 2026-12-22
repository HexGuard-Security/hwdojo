import { formatDate } from '@hwdojo/shared/format';
import { failureOf, showFailure } from './failure.ts';
import { fill, messages } from './session.ts';

/**
 * /account, two-step sign-in: set up an authenticator (QR code and key), turn it on with the first
 * code, save the backup codes (shown once: download or copy), and later make new codes or turn it
 * off with a code.
 */
const s = messages<string>('account-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const STATUS = '[data-mfa-status]';

interface Status {
  on: boolean;
  since: string | null;
  backupCodesLeft: number;
}

const say = (text: string) => {
  const el = $<HTMLElement>(STATUS);
  if (!el) return;
  el.textContent = text;
  delete el.dataset.failure;
};

/** A POST with the outcome: the parsed body, or the error code; shows network/server failures itself. */
async function post(path: string, body: unknown = {}): Promise<{ ok: true; data: unknown } | { ok: false; code: string } | null> {
  try {
    const res = await fetch(`/api/account/mfa${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (res.ok) return { ok: true, data: await res.json() };
    if (res.status < 500 && res.status !== 401) return { ok: false, code: ((await res.json().catch(() => ({}))) as { code?: string }).code ?? '' };
    showFailure($<HTMLElement>(STATUS), failureOf(res));
  } catch (problem) {
    showFailure($<HTMLElement>(STATUS), failureOf(problem));
  }
  return null;
}

const codeError = (code: string) => (code === 'LOCKED' ? t('account.mfa.locked') : code === 'WRONG_CODE' ? t('account.mfa.wrongCode') : t('account.mfa.failed'));

export async function start(email: string): Promise<void> {
  const section = $<HTMLElement>('[data-mfa]');
  if (!section) return;
  window.addEventListener('account-identity', (event) => {
    email = (event as CustomEvent<{ email?: string }>).detail.email ?? email;
  });
  const off = $<HTMLElement>('[data-mfa-off]');
  const setupPanel = $<HTMLElement>('[data-mfa-setup-panel]');
  const codesPanel = $<HTMLElement>('[data-mfa-codes-panel]');
  const on = $<HTMLElement>('[data-mfa-on]');
  let codes: string[] = [];

  const show = (panel: HTMLElement | null) => {
    for (const p of [off, setupPanel, codesPanel, on]) if (p) p.hidden = p !== panel;
  };
  const refresh = async () => {
    const res = await fetch('/api/account/mfa', { credentials: 'same-origin' }).catch(() => null);
    if (!res?.ok) return say(t('account.settingsFailed'));
    const status = (await res.json()) as Status;
    if (status.on) {
      const summary = $<HTMLElement>('[data-mfa-summary]');
      if (summary) summary.textContent = t('account.mfa.on', { date: status.since ? formatDate(new Date(status.since)) : '', count: String(status.backupCodesLeft) });
      show(on);
    } else show(off);
  };
  const showCodes = (list: string[]) => {
    codes = list;
    $<HTMLElement>('[data-mfa-codes]')?.replaceChildren(...list.map((c) => Object.assign(document.createElement('li'), { textContent: c })));
    show(codesPanel);
    $<HTMLButtonElement>('[data-mfa-download]')?.focus();
  };

  $('[data-mfa-setup]')?.addEventListener('click', async () => {
    const r = await post('/setup');
    if (!r) return;
    if (!r.ok) return say(t('account.mfa.failed'));
    const data = r.data as { secret: string; qrSvg: string };
    // The QR code is an SVG drawn by our own server from the otpauth URI.
    const qr = $<HTMLElement>('[data-mfa-qr]');
    if (qr) qr.innerHTML = data.qrSvg;
    const secret = $<HTMLElement>('[data-mfa-secret]');
    if (secret) secret.textContent = data.secret.replace(/(.{4})/g, '$1 ').trim();
    say('');
    show(setupPanel);
    $<HTMLInputElement>('#mfa-first')?.focus();
  });
  $('[data-mfa-cancel]')?.addEventListener('click', () => {
    say('');
    show(off);
  });
  $<HTMLFormElement>('[data-mfa-enable]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $<HTMLInputElement>('#mfa-first');
    const r = await post('/enable', { code: input?.value.trim() ?? '' });
    if (!r) return;
    if (!r.ok) {
      input?.setAttribute('aria-invalid', 'true');
      return say(codeError(r.code));
    }
    input?.removeAttribute('aria-invalid');
    if (input) input.value = '';
    say(t('account.mfa.turnedOn'));
    showCodes((r.data as { backupCodes: string[] }).backupCodes);
  });

  $<HTMLFormElement>('[data-mfa-manage]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const action = ((event as SubmitEvent).submitter as HTMLButtonElement | null)?.dataset.mfaAction;
    const input = $<HTMLInputElement>('#mfa-code');
    const r = await post(action === 'off' ? '/disable' : '/backup-codes', { code: input?.value.trim() ?? '' });
    if (!r) return;
    if (!r.ok) {
      input?.setAttribute('aria-invalid', 'true');
      return say(codeError(r.code));
    }
    input?.removeAttribute('aria-invalid');
    if (input) input.value = '';
    if (action === 'off') {
      say(t('account.mfa.turnedOff'));
      await refresh();
    } else {
      say('');
      showCodes((r.data as { backupCodes: string[] }).backupCodes);
    }
  });

  const asText = () => `${t('account.mfa.fileHeading', { email })}\n\n${codes.join('\n')}\n`;
  $('[data-mfa-download]')?.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([asText()], { type: 'text/plain' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'hwdojo-backup-codes.txt' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('[data-mfa-copy]')?.addEventListener('click', async () => {
    await navigator.clipboard?.writeText(asText()).catch(() => null);
    say(t('account.mfa.copied'));
  });
  $('[data-mfa-done]')?.addEventListener('click', async () => {
    codes = [];
    $<HTMLElement>('[data-mfa-codes]')?.replaceChildren();
    say('');
    await refresh();
  });

  await refresh();
}
