import { knownLab, pricingUrl, rememberLab } from './lab-return.ts';
import { messages, sessionState } from './session.ts';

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

const currency: Promise<Currency> = chosen
  ? Promise.resolve(chosen)
  : fetch('/api/payments/region')
      .then(async (r) => ((await r.json()) as { currency: Currency }).currency)
      .catch(() => 'USD' as Currency);
const session = sessionState();

const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-buy]')];
const disable = (disabled: boolean) => {
  for (const button of buttons) button.disabled = disabled;
};
const toSignIn = () => location.assign(`/sign-in?next=${encodeURIComponent(pricingUrl(lab))}`);

async function buy(plan: string | undefined) {
  const { kind } = await session;
  // sessionState() is already sending this Account to accept the Terms.
  if (kind === 'terms') return;
  if (kind === 'signed-out') {
    toSignIn();
    return;
  }
  // Signed in, or not known: the server decides. It answers 401 before it creates a Purchase.
  const fallback = await currency;
  const res = await fetch('/api/payments/checkout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ plan, currency: checked() ?? fallback }),
  }).catch(() => null);
  if (res?.status === 401) {
    toSignIn();
    return;
  }
  const to = res?.ok ? await res.json().then((data: { redirectUrl: string }) => data.redirectUrl, () => null) : null;
  if (to) {
    rememberLab(lab);
    location.assign(to);
    return;
  }
  disable(false);
  if (status) status.textContent = res?.status === 503 ? strings.unavailable : strings.failed;
}

// One checkout at a time: every Buy button stays off from the click until it fails or the page is left.
for (const button of buttons) {
  button.addEventListener('click', () => {
    disable(true);
    void buy(button.dataset.buy);
  });
}
// Back from the checkout or sign-in, the browser may show this page as it was left, or keep the buttons off on a reload.
disable(false);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) disable(false);
});

const initial = await currency;
if (!checked()) for (const r of radios) r.checked = r.value === initial;
