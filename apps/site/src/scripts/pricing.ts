import { currentUser, messages } from './session.ts';

type Currency = 'INR' | 'USD';
const KEY = 'hwdojo.currency';
const strings = messages<'unavailable' | 'failed'>('pricing-messages');
const status = document.querySelector<HTMLElement>('[data-pricing-status]');
const sections = [...document.querySelectorAll<HTMLElement>('section[data-currency]')];
const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="currency"]')];

const show = (currency: Currency) => {
  for (const s of sections) s.hidden = s.dataset.currency !== currency;
  for (const r of radios) r.checked = r.value === currency;
};

// Without JavaScript both price lists show. With it: the remembered choice, else the Cloudflare country's default.
let chosen: Currency | null = null;
try {
  const saved = localStorage.getItem(KEY);
  if (saved === 'INR' || saved === 'USD') chosen = saved;
} catch {
  // storage unavailable: fall back to the region default
}
if (!chosen) {
  chosen = await fetch('/api/payments/region')
    .then(async (r) => ((await r.json()) as { currency: Currency }).currency)
    .catch(() => 'USD' as Currency);
}
document.querySelector<HTMLElement>('[data-currency-switch]')!.hidden = false;
show(chosen);
for (const r of radios) {
  r.addEventListener('change', () => {
    show(r.value as Currency);
    try {
      localStorage.setItem(KEY, r.value);
    } catch {
      // not remembered, that's fine
    }
  });
}

const user = await currentUser();
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-buy]')) {
  button.addEventListener('click', async () => {
    if (!user) {
      location.assign(`/sign-in?next=${encodeURIComponent('/pricing')}`);
      return;
    }
    button.disabled = true;
    const res = await fetch('/api/payments/checkout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: button.dataset.buy, currency: button.dataset.currency }),
    }).catch(() => null);
    button.disabled = false;
    if (res?.ok) {
      location.assign(((await res.json()) as { redirectUrl: string }).redirectUrl);
      return;
    }
    if (status) status.textContent = res?.status === 503 ? strings.unavailable : strings.failed;
  });
}
