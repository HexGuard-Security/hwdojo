import { formatMoney } from '@hwdojo/shared';
import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/payments (spec #139, ticket #167): the list, per-currency totals and the CSV export. */
type Currency = 'INR' | 'USD';
interface Row {
  id: string;
  at: string;
  accountId: string | null;
  email: string | null;
  source: 'purchase' | 'grant';
  plan: string | null;
  months: number;
  days: number;
  currency: Currency | null;
  amountMinor: number | null;
  status: string;
}
type Totals = Record<Currency, { paidMinor: number; refundedMinor: number; netMinor: number }>;
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
};
const length = (r: Row) => [r.months ? t('admin.pay.months', { n: String(r.months) }) : '', r.days ? t('admin.pay.days', { n: String(r.days) }) : ''].filter(Boolean).join(' ');

const viewer = await adminGate(s, location.pathname + location.search, 'payments');
if (viewer) {
  $<HTMLElement>('[data-admin]').hidden = false;
  const form = $<HTMLFormElement>('[data-filters]');
  // The Overview's stuck-Purchases link opens this page already filtered.
  const initial = new URLSearchParams(location.search);
  for (const [k, v] of initial) {
    const field = form.elements.namedItem(k);
    if (field instanceof HTMLSelectElement || field instanceof HTMLInputElement) field.value = v;
  }
  // ---- Refund… and Receipts (#168) ----
  const dialog = $<HTMLDialogElement>('[data-refund-dialog]');
  let refunding: string | null = null;
  // The earlier request the dialog shows, sent back when the Admin asks again on purpose.
  let earlier: number | null = null;
  const refundButton = (r: Row) => {
    const b = el('button', { type: 'button', className: 'button', textContent: r.status === 'paid' ? t('admin.refund.open') : t('admin.refund.details') });
    b.setAttribute('aria-label', `${b.textContent}: ${r.email ?? r.id}, ${formatDateTime(new Date(r.at), tz)}`);
    b.addEventListener('click', async () => {
      const res = await fetch(`/api/admin/payments/${r.id}`, { credentials: 'same-origin' }).catch(() => null);
      if (!res?.ok) return;
      const d = (await res.json()) as { status: string; currency: Currency; amountMinor: number; months: number; paidAt: string | null; windowEnds: string | null; withinWindow: boolean; lastRequest: { id: number; at: string } | null; receipt: { viewUrl: string; canResend: boolean } | null };
      refunding = d.status === 'paid' ? r.id : null;
      const last = d.status === 'paid' ? d.lastRequest : null;
      earlier = last?.id ?? null;
      $<HTMLElement>('[data-refund-earlier]').hidden = !last;
      $('[data-refund-earlier-text]').textContent = last ? t('admin.refund.earlier', { at: formatDateTime(new Date(last.at), tz) }) : '';
      $<HTMLInputElement>('[data-refund-again]').checked = false;
      $('[data-refund-go]').textContent = t(last ? 'admin.refund.againGo' : 'admin.refund.go');
      $('[data-refund-amount]').textContent = t('admin.refund.amount', { amount: formatMoney(d.amountMinor, d.currency), months: String(d.months) });
      $('[data-refund-window]').textContent = d.paidAt && d.windowEnds ? t(d.withinWindow ? 'admin.refund.within' : 'admin.refund.outside', { paid: formatDateTime(new Date(d.paidAt), tz), ends: formatDateTime(new Date(d.windowEnds), tz) }) : '';
      // INR Receipts: View and Resend once they exist, else "None yet". USD: the provider's invoice, once there is one.
      const actions = $<HTMLElement>('[data-receipt-actions]');
      actions.replaceChildren();
      $('[data-receipt]').textContent = d.currency === 'INR' ? (d.receipt ? t('admin.refund.receipt') : t('admin.refund.receiptNone')) : '';
      if (d.receipt) {
        actions.append(el('a', { className: 'button', href: d.receipt.viewUrl, rel: 'noopener', target: '_blank', textContent: t(d.currency === 'INR' ? 'admin.refund.view' : 'admin.refund.invoice') }));
        if (d.receipt.canResend) {
          const resend = el('button', { type: 'button', className: 'button', textContent: t('admin.refund.resend') });
          resend.addEventListener('click', async () => {
            const ok = (await fetch(`/api/admin/payments/${r.id}/receipt/resend`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null))?.ok;
            $('[data-refund-error]').textContent = ok ? '' : t('admin.error.generic');
          });
          actions.append(resend);
        }
      }
      $<HTMLButtonElement>('[data-refund-go]').hidden = d.status !== 'paid';
      $<HTMLInputElement>('[data-refund-reason]').hidden = d.status !== 'paid';
      $('label[for="refund-reason"]').toggleAttribute('hidden', d.status !== 'paid');
      $<HTMLInputElement>('[data-refund-reason]').value = '';
      $('[data-refund-error]').textContent = '';
      dialog.showModal();
    });
    return b;
  };
  $<HTMLButtonElement>('[data-refund-go]').addEventListener('click', async (e) => {
    e.preventDefault();
    const reason = $<HTMLInputElement>('[data-refund-reason]').value.trim();
    if (reason.length < 3) return void ($('[data-refund-error]').textContent = t('admin.reasonRequired'));
    if (earlier !== null && !$<HTMLInputElement>('[data-refund-again]').checked) return void ($('[data-refund-error]').textContent = t('admin.refund.againRequired'));
    if (!refunding) return;
    const id = refunding;
    const go = $<HTMLButtonElement>('[data-refund-go]');
    go.disabled = true;
    const res = await fetch(`/api/admin/payments/${id}/refund`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason, ...(earlier !== null && { previousRequest: earlier }) }) }).catch(() => null);
    // No answer, or a server error, doesn't say whether the refund was asked for.
    const code = !res || res.status >= 500 ? 'NOT_CONFIRMED' : res.ok ? '' : (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '');
    go.disabled = false;
    // The Admin may have opened another Purchase meanwhile: leave that one open.
    if (refunding === id) dialog.close();
    $('[data-refund-status]').textContent = res?.ok ? t('admin.refund.requested') : (s[`admin.refund.error.${code}`] ?? t('admin.error.generic'));
    await load();
  });

  const load = async () => {
    const q = new URLSearchParams([...new FormData(form)].map(([k, v]) => [k, String(v)]).filter(([, v]) => v));
    const body = $<HTMLElement>('[data-rows]');
    const res = await fetch(`/api/admin/payments?${q}`, { credentials: 'same-origin' }).catch(() => null);
    body.setAttribute('aria-busy', 'false');
    const data = res?.ok ? ((await res.json()) as { rows: Row[]; totals: Totals }) : null;
    if (!data) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 7, className: 'muted', textContent: t('admin.search.loadFailed') })));
    $<HTMLElement>('[data-totals]').replaceChildren(
      ...(['INR', 'USD'] as const).map((c) =>
        el(
          'div',
          { className: 'card' },
          el('h3', { textContent: c }),
          el(
            'dl',
            {},
            el('dt', { textContent: t('admin.pay.paid') }),
            el('dd', { textContent: formatMoney(data.totals[c].paidMinor, c) }),
            el('dt', { textContent: t('admin.pay.refunded') }),
            el('dd', { textContent: formatMoney(data.totals[c].refundedMinor, c) }),
            el('dt', { textContent: t('admin.pay.net') }),
            el('dd', { textContent: formatMoney(data.totals[c].netMinor, c) }),
          ),
        ),
      ),
    );
    if (!data.rows.length) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 7, className: 'muted', textContent: t('admin.pay.none') })));
    body.replaceChildren(
      ...data.rows.map((r) =>
        el(
          'tr',
          {},
          el('td', { textContent: formatDateTime(new Date(r.at), tz) }),
          el('td', {}, r.accountId ? el('a', { href: `/admin/accounts#account=${encodeURIComponent(r.accountId)}`, textContent: r.email ?? r.accountId }) : t('admin.pay.deleted')),
          el('td', { textContent: t(`admin.pay.src.${r.source}`) }),
          el('td', { textContent: r.source === 'purchase' ? t('admin.pay.plan', { months: String(r.months) }) : length(r) }),
          el('td', { className: 'num', textContent: r.amountMinor !== null && r.currency ? formatMoney(r.amountMinor, r.currency) : '' }),
          el('td', { textContent: t(`admin.pay.st.${r.status}`) }),
          el('td', {}, ...(r.source === 'purchase' && r.status !== 'pending' ? [refundButton(r)] : [])),
        ),
      ),
    );
  };
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void load();
  });

  const exportForm = $<HTMLFormElement>('[data-export]');
  exportForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const error = $<HTMLElement>('[data-export-error]');
    error.textContent = '';
    const data = new FormData(exportForm);
    const reason = String(data.get('reason') ?? '').trim();
    if (reason.length < 3) return void (error.textContent = t('admin.reasonRequired'));
    const res = await fetch('/api/admin/payments/export', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: data.get('from'), to: data.get('to'), emails: data.get('emails') === 'on', reason }) }).catch(() => null);
    if (!res?.ok) {
      const body = res ? ((await res.json().catch(() => ({}))) as { message?: string }) : {};
      return void (error.textContent = body.message ?? t('admin.error.generic'));
    }
    const blob = await res.blob();
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'hwdojo-payments.csv';
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    $('[data-export-status]').textContent = t('admin.pay.exported', { name });
  });
  await load();
}
