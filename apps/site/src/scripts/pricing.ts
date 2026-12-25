import { knownLab, pricingUrl, rememberLab } from './lab-return.ts';
import { currentUser, messages } from './session.ts';

type Currency = 'INR' | 'USD';
const KEY = 'hwdojo.currency';
const strings = messages<'unavailable' | 'failed'>('pricing-messages');
const status = document.querySelector<HTMLElement>('[data-pricing-status]');
// Sent here from a Paid Lab's Bench without a Pass: say why.
const fromLab = new URLSearchParams(location.search).get('lab');
if (fromLab) document.querySelector<HTMLElement>('[data-lab-needs-pass]')?.removeAttribute('hidden');
const labs = JSON.parse(document.getElementById('pricing-labs')?.textContent ?? '[]') as { slug: string }[];
const lab = knownLab(labs, fromLab);
const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="currency"]')];
const checked = () => (radios.find((r) => r.checked)?.value as Currency | undefined) ?? null;

// The remembered choice, else the Cloudflare country's default. Choosing only ticks a radio:
// CSS swaps the prices in place, so nothing on the page moves.
let chosen: Currency | null = null;
try {
  const saved = localStorage.getItem(KEY);
  if (saved === 'INR' || saved === 'USD') chosen = saved;
} catch {
  // storage unavailable: fall back to the region default
}
for (const r of radios) {
  r.addEventListener('change', () => {
    try {
      localStorage.setItem(KEY, r.value);
    } catch {
      // not remembered, that's fine
    }
  });
}

if (!chosen) {
  chosen = await fetch('/api/payments/region')
    .then(async (r) => ((await r.json()) as { currency: Currency }).currency)
    .catch(() => 'USD' as Currency);
}
if (!checked()) for (const r of radios) r.checked = r.value === chosen;

const user = await currentUser();
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-buy]')) {
  button.addEventListener('click', async () => {
    if (!user) {
      location.assign(`/sign-in?next=${encodeURIComponent(pricingUrl(lab))}`);
      return;
    }
    button.disabled = true;
    const res = await fetch('/api/payments/checkout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: button.dataset.buy, currency: checked() ?? chosen }),
    }).catch(() => null);
    button.disabled = false;
    if (res?.ok) {
      rememberLab(lab);
      location.assign(((await res.json()) as { redirectUrl: string }).redirectUrl);
      return;
    }
    if (status) status.textContent = res?.status === 503 ? strings.unavailable : strings.failed;
  });
}
