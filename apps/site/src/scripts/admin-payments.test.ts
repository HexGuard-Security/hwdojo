// @vitest-environment jsdom
import { en } from '@hwdojo/shared/messages/en';
import { beforeEach, expect, it, vi } from 'vitest';

// The real Payments script, on the parts of admin/payments.astro the Refund… dialog uses. Only the network
// and the dialog's open and close are stand-ins; e2e/payments-admin.spec.ts covers the whole page.
const page = `
  <div data-admin hidden>
    <form data-filters></form><div data-totals></div><table><tbody data-rows></tbody></table>
    <p data-refund-status></p><form data-export></form>
  </div>
  <dialog data-refund-dialog>
    <p data-refund-amount></p><p data-refund-window></p><p data-receipt></p><div data-receipt-actions></div>
    <div data-refund-earlier hidden><p data-refund-earlier-text></p><input type="checkbox" data-refund-again /></div>
    <label for="refund-reason"></label><input id="refund-reason" data-refund-reason />
    <p data-refund-error></p><button data-refund-go></button>
  </dialog>
  <script type="application/json" id="admin-messages">${JSON.stringify(en)}</script>`;
const totals = { paidMinor: 0, refundedMinor: 0, netMinor: 0 };
const row = (id: string) => ({ id, at: '2026-12-05T10:00:00Z', accountId: null, email: null, source: 'purchase', plan: '3m', months: 3, days: 0, currency: 'INR', amountMinor: 149900, status: 'paid' });

let lastRequest: { id: number; at: string } | null;
let sent: { path: string; body: unknown }[];
let answer: (res: Response | Error) => void;

const el = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector) as T;
const go = () => el<HTMLButtonElement>('[data-refund-go]');
const status = () => el('[data-refund-status]').textContent;

async function openDialog(index = 0) {
  el('[data-refund-amount]').textContent = '';
  document.querySelectorAll<HTMLButtonElement>('[data-rows] button')[index]!.click();
  await vi.waitFor(() => expect(el('[data-refund-amount]').textContent).not.toBe(''));
  el<HTMLInputElement>('[data-refund-reason]').value = 'Bought by mistake';
}

beforeEach(async () => {
  vi.resetModules();
  lastRequest = null;
  sent = [];
  document.body.innerHTML = page;
  // jsdom has no showModal.
  const dialog = el<HTMLDialogElement>('dialog');
  dialog.showModal = () => void (dialog.open = true);
  dialog.close = () => void (dialog.open = false);
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/admin/me') return Response.json({ id: 'a', roles: ['admin'], sections: ['payments'], authorName: null });
    if (path.startsWith('/api/admin/payments?')) return Response.json({ rows: [row('pur_1'), row('pur_2')], totals: { INR: totals, USD: totals } });
    if (init?.method !== 'POST') return Response.json({ status: 'paid', currency: 'INR', amountMinor: 149900, months: 3, paidAt: null, windowEnds: null, withinWindow: true, lastRequest, receipt: null });
    sent.push({ path, body: JSON.parse(String(init.body)) });
    return new Promise<Response>((resolve, reject) => (answer = (res) => (res instanceof Error ? reject(res) : resolve(res))));
  });
  await import('./admin-payments.ts');
});

it('a first refund shows no warning, and the button is off until the answer arrives', async () => {
  await openDialog();
  expect(el('[data-refund-earlier]').hidden).toBe(true);
  expect(go().textContent).toBe(en['admin.refund.go']);
  go().click();
  go().click();
  expect(go().disabled).toBe(true);
  expect(sent).toEqual([{ path: '/api/admin/payments/pur_1/refund', body: { reason: 'Bought by mistake' } }]);
  answer(Response.json({ ok: true }, { status: 202 }));
  await vi.waitFor(() => expect(status()).toBe(en['admin.refund.requested']));
  expect(go().disabled).toBe(false);
  expect(el<HTMLDialogElement>('dialog').open).toBe(false);
});

it('an earlier request shows a warning, and asking again needs the box ticked', async () => {
  lastRequest = { id: 7, at: '2026-12-06T10:00:00Z' };
  await openDialog();
  expect(el('[data-refund-earlier]').hidden).toBe(false);
  expect(el('[data-refund-earlier-text]').textContent).toMatch(/already asked for on .*2026.*Check the payment provider first/);
  expect(go().textContent).toBe(en['admin.refund.againGo']);
  go().click();
  expect(el('[data-refund-error]').textContent).toBe(en['admin.refund.againRequired']);
  expect(sent).toEqual([]);
  el<HTMLInputElement>('[data-refund-again]').checked = true;
  go().click();
  expect(sent[0]?.body).toEqual({ reason: 'Bought by mistake', previousRequest: 7 });
  answer(Response.json({ code: 'ALREADY_REQUESTED' }, { status: 409 }));
  await vi.waitFor(() => expect(status()).toBe(en['admin.refund.error.ALREADY_REQUESTED']));
  // The tick never carries over to the next time the dialog opens.
  await openDialog();
  expect(el<HTMLInputElement>('[data-refund-again]').checked).toBe(false);
});

it.each([
  ['the provider call failed', Response.json({ code: 'NOT_CONFIRMED' }, { status: 502 })],
  ['the server failed', new Response('Something went wrong', { status: 500 })],
  ['no answer came back', new TypeError('network')],
])('says to check the provider when %s', async (_, res) => {
  await openDialog();
  go().click();
  answer(res);
  await vi.waitFor(() => expect(status()).toBe(en['admin.refund.error.NOT_CONFIRMED']));
});

it('a late answer leaves another Purchase’s dialog open', async () => {
  await openDialog();
  go().click();
  el<HTMLDialogElement>('dialog').close();
  await openDialog(1);
  expect(go().disabled).toBe(true);
  answer(Response.json({ ok: true }, { status: 202 }));
  await vi.waitFor(() => expect(status()).toBe(en['admin.refund.requested']));
  expect(el<HTMLDialogElement>('dialog').open).toBe(true);
});
