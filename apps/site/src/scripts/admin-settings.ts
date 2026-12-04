import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/settings (spec #139, ticket #164): Pass prices and checkout, and read-only settings. */
type Currency = 'INR' | 'USD';
interface Pricing {
  placeholder: boolean;
  checkoutOpen: boolean;
  plans: { id: string; months: number; prices: Record<Currency, number> }[];
}
interface Settings {
  pricing: { live: Pricing; pending: Pricing | null; scheduledAt: string | null; publishing: boolean } | 'NOT_SET_UP';
  server: { name: string; value: string; source: string }[];
}

const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const major = (minor: number) => (minor / 100).toFixed(2);
const symbol: Record<Currency, string> = { INR: '₹', USD: '$' };
const summary = (p: Pricing) =>
  [
    p.plans.map((plan) => t('admin.settings.planLine', { months: String(plan.months), inr: `₹${major(plan.prices.INR)}`, usd: `$${major(plan.prices.USD)}` })).join('; '),
    t(p.checkoutOpen ? 'admin.settings.open' : 'admin.settings.closed'),
    p.placeholder ? t('admin.settings.isPlaceholder') : '',
  ]
    .filter(Boolean)
    .join('. ');

const viewer = await adminGate(s, '/admin/settings', 'settings');
if (viewer) {
  $<HTMLElement>('[data-admin]').hidden = false;
  const load = async () => {
    const res = await fetch('/api/admin/settings', { credentials: 'same-origin' }).catch(() => null);
    if (!res?.ok) return void ($('[data-live]').textContent = t('admin.search.loadFailed'));
    const settings = (await res.json()) as Settings;
    $<HTMLElement>('[data-server]').replaceChildren(
      ...settings.server.flatMap((row) => [
        Object.assign(document.createElement('dt'), { textContent: t(`admin.settings.server.${row.name}`) }),
        (() => {
          const dd = document.createElement('dd');
          dd.append(row.value === 'set' || row.value === 'unset' ? t(`admin.settings.${row.value}`) : row.value, ' ', Object.assign(document.createElement('span'), { className: 'source', textContent: t(`admin.settings.source.${row.source}`) }));
          return dd;
        })(),
      ]),
    );
    if (settings.pricing === 'NOT_SET_UP') {
      $('[data-live]').textContent = t('admin.settings.notSetUp');
      $<HTMLFormElement>('[data-prices-form]').hidden = true;
      return;
    }
    const { live, pending, scheduledAt, publishing } = settings.pricing;
    $('[data-live]').textContent = t('admin.settings.live', { summary: summary(live) });
    const pendingBox = $<HTMLElement>('[data-pending]');
    // Published but not live yet (its Release is pending or building), or waiting / scheduled as unpublished changes.
    const next = pending ?? (publishing ? live : null);
    pendingBox.hidden = !next;
    pendingBox.textContent = next ? t(publishing ? 'admin.settings.publishing' : scheduledAt ? 'admin.settings.scheduled' : 'admin.settings.waiting', { summary: summary(next), when: scheduledAt ? formatDateTime(new Date(scheduledAt), tz) : '' }) : '';
    if (publishing) $('[data-live]').textContent = t('admin.settings.liveSoon');
    const shown = pending ?? live;
    $<HTMLElement>('[data-plans]').replaceChildren(
      ...shown.plans.map((plan) => {
        const fieldset = document.createElement('fieldset');
        fieldset.dataset.plan = plan.id;
        fieldset.dataset.months = String(plan.months);
        fieldset.append(Object.assign(document.createElement('legend'), { textContent: t('admin.settings.plan', { months: String(plan.months) }) }));
        for (const c of ['INR', 'USD'] as const) {
          const label = Object.assign(document.createElement('label'), { textContent: t('admin.settings.priceIn', { currency: `${c} (${symbol[c]})` }) });
          label.append(Object.assign(document.createElement('input'), { type: 'number', min: '1', step: '0.01', required: true, value: major(plan.prices[c]), inputMode: 'decimal', name: `${plan.id}-${c}` }));
          (label.lastElementChild as HTMLInputElement).dataset.currency = c;
          fieldset.append(label);
        }
        return fieldset;
      }),
    );
    $<HTMLInputElement>('[data-checkout-open]').checked = shown.checkoutOpen;
    $<HTMLInputElement>('[data-placeholder]').checked = shown.placeholder;
    $<HTMLButtonElement>('[data-prices-save]').disabled = publishing;
  };

  const at = $<HTMLInputElement>('[data-at]');
  for (const r of document.querySelectorAll<HTMLInputElement>('[data-when]')) r.addEventListener('change', () => (at.disabled = r.value !== 'at' || !r.checked));
  $<HTMLFormElement>('[data-prices-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const error = $<HTMLElement>('[data-prices-error]');
    error.textContent = '';
    const reason = $<HTMLInputElement>('[data-reason]').value.trim();
    if (reason.length < 3) {
      error.textContent = t('admin.reasonRequired');
      return;
    }
    const later = !at.disabled;
    if (later && !at.value) {
      error.textContent = t('admin.settings.pickTime');
      return;
    }
    const plans = [...document.querySelectorAll<HTMLFieldSetElement>('[data-plan]')].map((f) => ({
      id: f.dataset.plan!,
      months: Number(f.dataset.months),
      prices: Object.fromEntries([...f.querySelectorAll<HTMLInputElement>('input[data-currency]')].map((i) => [i.dataset.currency, Math.round(Number(i.value) * 100)])) as Record<Currency, number>,
    }));
    const res = await fetch('/api/admin/settings/pricing', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plans, checkoutOpen: $<HTMLInputElement>('[data-checkout-open]').checked, placeholder: $<HTMLInputElement>('[data-placeholder]').checked, reason, at: later ? new Date(at.value).toISOString() : null }),
    }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { code?: string; errors?: string[]; publishAt?: string | null }) : {};
    if (!res?.ok) {
      error.textContent = body.errors?.join(' ') ?? s[`admin.settings.error.${body.code ?? ''}`] ?? t('admin.error.generic');
      return;
    }
    $<HTMLInputElement>('[data-reason]').value = '';
    await load();
    $('[data-pending]').textContent += ` ${t(body.publishAt ? 'admin.settings.doneLater' : 'admin.settings.doneNow')}`;
  });
  await load();
}
