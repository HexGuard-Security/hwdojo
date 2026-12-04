import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { setBadge } from './admin-shell.ts';
import { fill, messages } from './session.ts';

/** /admin/support (spec #139, ticket #163): the inbox by state, and deleting spam with a reason. */
interface Row {
  id: number;
  email: string;
  topic: string;
  preview: string;
  state: 'new' | 'replied' | 'closed';
  lastActivityAt: string;
}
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

const viewer = await adminGate(s, '/admin/support', 'support');
if (viewer) {
  $<HTMLElement>('[data-admin]').hidden = false;
  const body = $<HTMLElement>('[data-messages]');
  const del = $<HTMLButtonElement>('[data-delete]');
  let state = 'new';
  const selected = new Set<number>();
  const load = async () => {
    const res = await fetch(`/api/admin/support?state=${state}`, { credentials: 'same-origin' }).catch(() => null);
    const data = res?.ok ? ((await res.json()) as { messages: Row[]; newCount: number }) : null;
    body.setAttribute('aria-busy', 'false');
    selected.clear();
    del.disabled = true;
    if (!data) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t('admin.search.loadFailed') })));
    setBadge('support', data.newCount);
    if (!data.messages.length) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t(`admin.support.none.${state}`) })));
    body.replaceChildren(
      ...data.messages.map((m) => {
        const box = el('input', { type: 'checkbox' });
        box.setAttribute('aria-label', t('admin.support.selectOne', { email: m.email }));
        box.addEventListener('change', () => {
          if (box.checked) selected.add(m.id);
          else selected.delete(m.id);
          del.disabled = selected.size === 0;
        });
        return el(
          'tr',
          {},
          el('td', {}, box),
          el('td', {}, el('a', { href: `/admin/support/view?id=${m.id}`, textContent: m.email })),
          el('td', {}, m.topic, el('span', { className: 'preview', textContent: m.preview })),
          el('td', { textContent: t(`admin.support.state.${m.state}`) }),
          el('td', { textContent: formatDateTime(new Date(m.lastActivityAt), tz) }),
        );
      }),
    );
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-state]')) {
    b.addEventListener('click', () => {
      state = b.dataset.state ?? 'new';
      for (const o of document.querySelectorAll<HTMLButtonElement>('[data-state]')) o.setAttribute('aria-pressed', String(o === b));
      void load();
    });
  }
  const dialog = $<HTMLDialogElement>('[data-delete-dialog]');
  del.addEventListener('click', () => {
    $('[data-delete-lede]').textContent = t('admin.support.deleteLede', { n: String(selected.size) });
    $<HTMLInputElement>('[data-delete-reason]').value = '';
    $('[data-delete-error]').textContent = '';
    dialog.showModal();
  });
  $<HTMLButtonElement>('[data-delete-go]').addEventListener('click', async (e) => {
    e.preventDefault();
    const reason = $<HTMLInputElement>('[data-delete-reason]').value.trim();
    if (reason.length < 3) return void ($('[data-delete-error]').textContent = t('admin.reasonRequired'));
    const res = await fetch('/api/admin/support/delete', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [...selected], reason }) }).catch(() => null);
    if (!res?.ok) return void ($('[data-delete-error]').textContent = t('admin.error.generic'));
    const { deleted } = (await res.json()) as { deleted: number };
    dialog.close();
    $('[data-support-status]').textContent = t('admin.support.deleted', { n: String(deleted) });
    await load();
  });
  await load();
}
