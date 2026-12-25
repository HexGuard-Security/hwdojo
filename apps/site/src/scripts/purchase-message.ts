import { takeLab } from './lab-return.ts';
import { fill, messages } from './session.ts';

/** Account, back from checkout: thanks once the Pass is active, with the way back to the Lab it was bought for. */
export function showPurchase(active: boolean) {
  // Still being confirmed: say nothing yet, and keep the remembered Lab.
  if (!active || new URLSearchParams(location.search).get('purchase') !== 'complete') return;
  const labs = JSON.parse(document.getElementById('account-labs')?.textContent ?? '[]') as { slug: string; title: string; benchUrl: string }[];
  const lab = takeLab(labs);
  const back = document.querySelector<HTMLAnchorElement>('[data-purchased-lab]');
  // The link goes in first, so it is announced together with the message.
  if (lab && back) {
    back.href = lab.benchUrl;
    back.textContent = fill(messages<'pass.backToLab'>('pass-messages')['pass.backToLab'] ?? '', { lab: lab.title });
    back.hidden = false;
  }
  document.querySelector('[data-purchased]')?.removeAttribute('hidden');
}
