import { formatDate, formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/** /admin/support/view?id=… (spec #139, ticket #163): one conversation, the sender's Account, Reply. */
interface Message {
  id: number;
  email: string;
  topic: string;
  message: string;
  state: 'new' | 'replied' | 'closed';
  createdAt: string;
  replies: { id: number; body: string; sentAt: string; by: string; inbound: boolean }[];
  account: { id: string; email: string; name: string; matchedBy: 'sign-in' | 'email'; progress: { lessonsComplete: number; lessonsInProgress: number; labsComplete: number }; pass?: { active: boolean; endsAt: string | null }; audit: { action: string; at: string; reason: string }[] } | null;
  earlier: { id: number; topic: string; state: string; createdAt: string }[];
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
const id = Number(new URLSearchParams(location.search).get('id'));
const api = (path: string, body?: unknown) => fetch(`/api/admin/support/${id}${path}`, { credentials: 'same-origin', ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });

const viewer = await adminGate(s, location.pathname + location.search, 'support');
if (viewer) {
  const draw = (m: Message) => {
    $<HTMLElement>('[data-admin]').hidden = false;
    $('[data-heading]').textContent = m.topic;
    $('[data-meta]').textContent = t('admin.support.metaLine', { email: m.email, state: t(`admin.support.state.${m.state}`) });
    document.title = `${m.topic} · ${t('admin.section.support')} · hwdojo`;
    $<HTMLElement>('[data-thread]').replaceChildren(
      el('li', {}, el('p', { className: 'who', textContent: t('admin.support.wrote', { who: m.email, when: formatDateTime(new Date(m.createdAt), tz) }) }), el('p', { className: 'body', textContent: m.message })),
      ...m.replies.map((r) => el('li', { className: r.inbound ? '' : 'ours' }, el('p', { className: 'who', textContent: t(r.inbound ? 'admin.support.wrote' : 'admin.support.replied', { who: r.by, when: formatDateTime(new Date(r.sentAt), tz) }) }), el('p', { className: 'body', textContent: r.body }))),
    );
    $<HTMLButtonElement>('[data-close]').hidden = m.state === 'closed';
    $<HTMLButtonElement>('[data-reopen]').hidden = m.state !== 'closed';
    const a = m.account;
    $<HTMLElement>('[data-account]').replaceChildren(
      ...(a
        ? [
            el(
              'dl',
              {},
              el('dt', { textContent: t('admin.support.acc.account') }),
              el('dd', {}, el('a', { href: `/admin/accounts#account=${encodeURIComponent(a.id)}`, textContent: a.email })),
              el('dt', { textContent: t('admin.support.acc.matched') }),
              el('dd', { textContent: t(`admin.support.acc.by.${a.matchedBy}`) }),
              el('dt', { textContent: t('admin.support.acc.pass') }),
              el('dd', { textContent: a.pass?.active && a.pass.endsAt ? t('admin.support.acc.passUntil', { date: formatDate(new Date(a.pass.endsAt)) }) : t('admin.support.acc.noPass') }),
              el('dt', { textContent: t('admin.support.acc.progress') }),
              el('dd', { textContent: t('admin.support.acc.progressLine', { lessons: String(a.progress.lessonsComplete), labs: String(a.progress.labsComplete) }) }),
              el('dt', { textContent: t('admin.support.acc.actions') }),
              el('dd', { textContent: a.audit.length ? a.audit.slice(0, 3).map((x) => `${x.action} (${formatDate(new Date(x.at))})`).join(', ') : t('admin.support.acc.noActions') }),
            ),
          ]
        : [el('p', { className: 'hint', textContent: t('admin.support.noAccount') })]),
    );
    $<HTMLElement>('[data-earlier]').replaceChildren(
      ...(m.earlier.length
        ? m.earlier.map((e) => el('li', {}, el('a', { href: `/admin/support/view?id=${e.id}`, textContent: `${e.topic}, ${formatDate(new Date(e.createdAt))}` }), ` (${t(`admin.support.state.${e.state}`)})`))
        : [el('li', { className: 'hint', textContent: t('admin.support.noEarlier') })]),
    );
  };
  const load = async () => {
    const res = Number.isSafeInteger(id) && id > 0 ? await api('').catch(() => null) : null;
    if (!res?.ok) {
      const gate = $<HTMLElement>('[data-gate]');
      gate.hidden = false;
      gate.textContent = t('admin.support.notFound');
      return;
    }
    draw((await res.json()) as Message);
  };
  const status = $<HTMLElement>('[data-reply-status]');
  const error = $<HTMLElement>('[data-reply-error]');
  $<HTMLFormElement>('[data-reply-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    const body = $<HTMLTextAreaElement>('[data-reply-body]');
    if (!body.value.trim()) return void (error.textContent = t('admin.support.error.EMPTY'));
    const send = $<HTMLButtonElement>('[data-reply-send]');
    send.disabled = true;
    status.textContent = t('admin.support.sending');
    const res = await api('/reply', { body: body.value }).catch(() => null);
    send.disabled = false;
    if (!res?.ok) {
      const code = res ? (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
      status.textContent = '';
      error.textContent = s[`admin.support.error.${code}`] ?? t('admin.error.generic');
      return;
    }
    body.value = '';
    status.textContent = t('admin.support.sent');
    await load();
  });
  for (const [sel, state] of [
    ['[data-close]', 'closed'],
    ['[data-reopen]', 'new'],
  ] as const) {
    $<HTMLButtonElement>(sel).addEventListener('click', async () => {
      const res = await api('/state', { state }).catch(() => null);
      status.textContent = res?.ok ? t(state === 'closed' ? 'admin.support.closed' : 'admin.support.reopened') : t('admin.error.generic');
      await load();
    });
  }
  await load();
}
