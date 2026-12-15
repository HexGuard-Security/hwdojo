import { type Currency, formatDate, formatDateTime, formatMoney } from '@hwdojo/shared/format';
import { fill, messages } from './session.ts';
import { adminGate } from './admin-gate.ts';

/** /admin/accounts: rendered entirely from /api/admin. Every change asks for a reason. */
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel);
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

interface AccountView {
  id: string;
  email: string;
  name: string;
  createdAt: string;
  lastSeenAt: string | null;
  signInMethods: string[];
  roles: ('admin' | 'editor' | 'reviewer' | 'moderator')[];
  disabled: boolean;
  emailUndeliverable: boolean;
  twoStep?: { on: boolean; since: string | null; backupCodesLeft: number };
  progress: { lessonsComplete: number; lessonsInProgress: number; labsComplete: number };
  audit: { action: string; details: Details; reason: string; at: string; actor: string }[];
  /** The email record (#166). */
  emails?: { kind: string; subject: string; status: string; sentAt: string }[];
  pass: {
    endsAt: string | null;
    active: boolean;
    entries: {
      id: number;
      kind: 'purchase' | 'grant';
      months: number;
      days: number;
      at: string;
      cancelled: 'refund' | 'revoked' | null;
      cancelledAt: string | null;
      provider?: string;
      currency?: string;
      amountMinor?: number;
      revocable: boolean;
      paidLabsCompletedBeforeRefund?: { lab: string; at: string | null }[];
    }[];
  };
  flags: { lab: string; at: string; outcome: string }[];
  sharing: SharingEvent[];
}
type Details = { role?: string; months?: number; days?: number };
interface SharingEvent {
  lab: string;
  at: string;
  submitter: string;
  source: string;
}

const api = (path: string, init?: RequestInit) =>
  fetch(`/api/admin${path}`, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...init?.headers } });

// Not allowed here: the admin sections (drawn at once, for Admins) give way to the explanation.
const viewer = await adminGate(s, '/admin/accounts', 'accounts');
if (!viewer) {
  $<HTMLElement>('[data-admin]')!.hidden = true;
} else {
  const amount = (months = 0, days = 0) =>
    [months ? `${months} month${months === 1 ? '' : 's'}` : '', days ? `${days} day${days === 1 ? '' : 's'}` : ''].filter(Boolean).join(' ') || '0 days';
  const li = (text: string) => Object.assign(document.createElement('li'), { textContent: text });
  /** A list, or one plain line saying it's empty (spec #95: empty admin lists need no action). */
  const listOrNone = <T>(items: T[], render: (x: T) => HTMLElement, none: Parameters<typeof t>[0] = 'admin.none') =>
    items.length ? items.map(render) : [li(t(none))];
  const when = (iso: string) => formatDateTime(new Date(iso), tz);
  const sharingLine = (e: SharingEvent) => li(`${when(e.at)} · ${t('admin.sharingLine', { submitter: e.submitter, source: e.source, lab: e.lab })}`);

  const describe = (a: { action: string; details: Details }) =>
    a.action === 'grant'
      ? t('admin.action.grant', { amount: amount(a.details.months, a.details.days) })
      : a.action === 'revoke'
        ? t('admin.action.revoke', { amount: amount(a.details.months, a.details.days) })
        : a.action === 'role-add'
      ? t('admin.addRole', { role: t(`admin.role.${a.details.role}`) })
      : a.action === 'role-remove'
        ? t('admin.removeRole', { role: t(`admin.role.${a.details.role}`) })
        : a.action === 'reset-two-step'
          ? t('admin.action.twoStepReset')
          : a.action === 'disable'
          ? t('admin.disable')
          : a.action === 'enable'
            ? t('admin.enable')
            : a.action;

  const loadRecent = async () => {
    const { events } = (await (await api('/sharing')).json()) as { events: SharingEvent[] };
    $('[data-sharing]')?.replaceChildren(...listOrNone(events, sharingLine, 'admin.noSharing'));
    $('[data-sharing]')?.setAttribute('aria-busy', 'false');
    const { actions } = (await (await api('/audit')).json()) as { actions: { action: string; details: Details; reason: string; at: string; actor: string; target: string }[] };
    const list = $('[data-recent]');
    list?.setAttribute('aria-busy', 'false');
    list?.replaceChildren(
      ...(actions.length
        ? actions.map((a) => {
            const li = document.createElement('li');
            li.textContent = `${formatDateTime(new Date(a.at), tz)} · ${a.actor} → ${a.target}: ${describe(a)}. “${a.reason}”`;
            return li;
          })
        : [Object.assign(document.createElement('li'), { textContent: t('admin.noActions') })]),
    );
  };

  const reasonDialog = $<HTMLDialogElement>('[data-reason-dialog]');
  const askReason = (title: string): Promise<string | null> =>
    new Promise((resolve) => {
      if (!reasonDialog) return resolve(null);
      $('[data-reason-title]')!.textContent = title;
      const field = $<HTMLTextAreaElement>('#reason');
      if (field) field.value = '';
      reasonDialog.returnValue = '';
      reasonDialog.showModal();
      reasonDialog.addEventListener('close', () => resolve(reasonDialog.returnValue === 'confirm' ? (field?.value.trim() ?? '') : null), { once: true });
    });

  const status = $<HTMLElement>('[data-action-status]');
  const act = async (id: string, title: string, path: string, body: Record<string, unknown>) => {
    const reason = await askReason(title);
    if (!reason) return;
    const res = await api(`/accounts/${id}${path}`, { method: 'POST', body: JSON.stringify({ ...body, reason }) });
    const code = res.ok ? null : ((await res.json().catch(() => ({}))) as { code?: string }).code;
    if (status) status.textContent = res.ok ? t('admin.done') : (s[`admin.error.${code}`] ?? t('admin.error.generic'));
    await showAccount(id);
    await loadRecent();
  };

  let currentId = '';
  const showAccount = async (id: string) => {
    currentId = id;
    const res = await api(`/accounts/${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const a = (await res.json()) as AccountView;
    const view = $<HTMLElement>('[data-account-view]');
    if (view) view.hidden = false;
    $('[data-account-email]')!.textContent = a.email;
    const facts: [string, string][] = [
      [t('admin.account'), a.name],
      [t('admin.joined'), formatDate(new Date(a.createdAt), tz)],
      [t('admin.lastSeen'), a.lastSeenAt ? formatDateTime(new Date(a.lastSeenAt), tz) : t('admin.never')],
      [t('admin.methods'), a.signInMethods.join(', ') || '—'],
      [t('admin.roles'), a.roles.map((r) => t(`admin.role.${r}`)).join(', ') || t('admin.noRoles')],
      [t('admin.twoStep'), a.twoStep?.on ? t('admin.twoStepOn', { date: a.twoStep.since ? formatDate(new Date(a.twoStep.since), tz) : '', count: String(a.twoStep.backupCodesLeft) }) : t('admin.twoStepOff')],
      [t('admin.status'), [a.disabled ? t('admin.disabled') : t('admin.active'), ...(a.emailUndeliverable ? [t('admin.undeliverable')] : [])].join(' · ')],
      [
        t('admin.progress'),
        t('admin.progressSummary', {
          lessons: String(a.progress.lessonsComplete),
          inProgress: String(a.progress.lessonsInProgress),
          labs: String(a.progress.labsComplete),
        }),
      ],
    ];
    $('[data-account-facts]')?.replaceChildren(
      ...facts.flatMap(([k, v]) => [Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v })]),
    );
    const button = (label: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'button';
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    };
    $('[data-account-actions]')?.replaceChildren(
      button(a.disabled ? t('admin.enable') : t('admin.disable'), () =>
        void act(a.id, a.disabled ? t('admin.enable') : t('admin.disable'), '/disabled', { disabled: !a.disabled }),
      ),
      // A Learner who lost their authenticator and backup codes: support turns it off (reason required).
      ...(a.twoStep?.on ? [button(t('admin.twoStepReset'), () => void act(a.id, t('admin.twoStepResetTitle'), '/two-step/reset', {}))] : []),
      ...(['editor', 'reviewer', 'moderator', 'admin'] as const).map((role) => {
        const has = a.roles.includes(role);
        const label = t(has ? 'admin.removeRole' : 'admin.addRole', { role: t(`admin.role.${role}`) });
        return button(label, () => void act(a.id, label, '/roles', { role, grant: !has }));
      }),
    );
    const p = a.pass;
    $('[data-pass-summary]')!.textContent = p.endsAt
      ? t(p.active ? 'admin.passActive' : 'admin.passEnded', { date: formatDate(new Date(p.endsAt), tz) })
      : t('admin.passNone');
    $('[data-pass-history]')?.replaceChildren(
      ...listOrNone(p.entries, (e) => {
        const row = document.createElement('li');
        const what =
          e.kind === 'purchase'
            ? `${t('admin.entry.purchase')} · ${amount(e.months, e.days)}${e.amountMinor !== undefined && e.currency ? ` · ${formatMoney(e.amountMinor, e.currency as Currency)}` : ''}${e.provider ? ` · ${e.provider}` : ''}`
            : `${t('admin.entry.grant')} · ${amount(e.months, e.days)}`;
        const status = e.cancelled && e.cancelledAt ? ` · ${t(e.cancelled === 'refund' ? 'admin.entry.refund' : 'admin.entry.revoked', { date: formatDate(new Date(e.cancelledAt), tz) })}` : '';
        row.append(Object.assign(document.createElement('span'), { textContent: `${formatDate(new Date(e.at), tz)} · ${what}${status}` }));
        if (e.revocable) row.append(button(t('admin.revoke'), () => void act(a.id, `${t('admin.revoke')}: ${amount(e.months, e.days)}`, `/grants/${e.id}/revoke`, {})));
        if (e.paidLabsCompletedBeforeRefund) {
          const labs = e.paidLabsCompletedBeforeRefund.map((l) => l.lab).join(', ') || t('admin.noPaidLabs');
          row.append(Object.assign(document.createElement('span'), { className: 'note', textContent: t('admin.paidLabsBeforeRefund', { labs }) }));
        }
        return row;
      }, 'admin.noPassHistory'),
    );
    $('[data-account-flags]')?.replaceChildren(...listOrNone(a.flags, (f) => li(`${when(f.at)} · ${f.lab} · ${t(`admin.outcome.${f.outcome}`)}`), 'admin.noFlags'));
    $('[data-account-sharing]')?.replaceChildren(...listOrNone(a.sharing, sharingLine, 'admin.noSharing'));
    $('[data-account-emails]')?.replaceChildren(...listOrNone(a.emails ?? [], (e) => li(`${when(e.sentAt)} · ${e.subject} · ${t(`admin.email.status.${e.status}`)}`), 'admin.email.none'));
    $('[data-account-audit]')?.replaceChildren(
      ...(a.audit.length
        ? a.audit.map((e) => Object.assign(document.createElement('li'), { textContent: `${formatDateTime(new Date(e.at), tz)} · ${e.actor}: ${describe(e)}. “${e.reason}”` }))
        : [Object.assign(document.createElement('li'), { textContent: t('admin.noActions') })]),
    );
  };

  $<HTMLFormElement>('[data-grant]')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const months = Number($<HTMLInputElement>('#grant-months')?.value || 0);
    const days = Number($<HTMLInputElement>('#grant-days')?.value || 0);
    if (currentId) void act(currentId, t('admin.grantTitle', { amount: amount(months, days) }), '/grants', { months, days });
  });
  const grantButton = $<HTMLButtonElement>('[data-grant-button]');
  if (grantButton) grantButton.disabled = false;

  $<HTMLFormElement>('[data-search]')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const q = $<HTMLInputElement>('#q')?.value.trim() ?? '';
    const { accounts } = (await (await api(`/accounts?email=${encodeURIComponent(q)}`)).json()) as { accounts: { id: string; email: string; disabled: boolean }[] };
    $('[data-results]')?.replaceChildren(
      ...(accounts.length
        ? accounts.map((acc) => {
            const li = document.createElement('li');
            const a = document.createElement('a');
            a.href = `#account=${acc.id}`;
            a.textContent = acc.email + (acc.disabled ? ` (${t('admin.disabled')})` : '');
            li.append(a);
            return li;
          })
        : [Object.assign(document.createElement('li'), { textContent: t('admin.noResults') })]),
    );
  });

  const searchButton = $<HTMLButtonElement>('[data-search-button]');
  if (searchButton) searchButton.disabled = false;

  // The Accounts table and summary (#281): one request per filter or sort change.
  interface DirRow {
    id: string;
    email: string;
    name: string;
    roles: string[];
    disabled: boolean;
    createdAt: string;
    lastSeenAt: string | null;
    pass: 'active' | 'ended' | 'none';
    passEndsAt: string | null;
    paid: boolean;
  }
  const dirForm = $<HTMLFormElement>('[data-dir-controls]');
  const loadDirectory = async () => {
    const rows = $<HTMLElement>('[data-dir-rows]');
    const status = $('[data-dir-status]');
    const data = dirForm ? new FormData(dirForm) : new FormData();
    const q = new URLSearchParams({ filter: String(data.get('filter') ?? 'all'), sort: String(data.get('sort') ?? 'joined') });
    const res = await api(`/accounts/directory?${q}`).catch(() => null);
    rows?.setAttribute('aria-busy', 'false');
    if (!res?.ok) {
      if (status) status.textContent = t('admin.dir.error');
      return;
    }
    const d = (await res.json()) as { summary: Record<string, number>; total: number; accounts: DirRow[] };
    for (const el of document.querySelectorAll<HTMLElement>('[data-dir-count]')) el.textContent = (d.summary[el.dataset.dirCount ?? ''] ?? 0).toLocaleString();
    $('[data-dir-summary]')?.setAttribute('aria-busy', 'false');
    const day = (iso: string | null) => (iso ? formatDate(new Date(iso), tz) : t('admin.dir.never'));
    const cell = (text: string) => Object.assign(document.createElement('td'), { textContent: text });
    rows?.replaceChildren(
      ...(d.accounts.length
        ? d.accounts.map((a) => {
            const tr = document.createElement('tr');
            const link = Object.assign(document.createElement('a'), { href: `#account=${encodeURIComponent(a.id)}`, textContent: a.email });
            const first = document.createElement('td');
            first.append(link);
            const pass = a.pass === 'none' ? t('admin.dir.pass.none') : t(`admin.dir.pass.${a.pass}`, { date: day(a.passEndsAt) });
            const roles = [...a.roles.map((r) => t(`admin.role.${r}`)), ...(a.disabled ? [t('admin.disabled')] : [])].join(', ');
            tr.append(first, cell(a.name), cell(day(a.createdAt)), cell(day(a.lastSeenAt)), cell(pass), cell(a.paid ? t('admin.dir.yes') : t('admin.dir.no')), cell(roles || '–'));
            return tr;
          })
        : [(() => {
            const tr = document.createElement('tr');
            const td = cell(t('admin.dir.empty'));
            td.colSpan = 7;
            tr.append(td);
            return tr;
          })()]),
    );
    if (status) {
      const v = { shown: d.accounts.length.toLocaleString(), total: d.total.toLocaleString() };
      status.textContent = d.accounts.length < d.total ? t('admin.dir.countCapped', v) : t('admin.dir.count', v);
    }
  };
  dirForm?.addEventListener('change', () => void loadDirectory());
  dirForm?.addEventListener('submit', (e) => e.preventDefault());
  void loadDirectory();

  const route = () => {
    const id = /account=([^&]+)/.exec(location.hash)?.[1];
    if (id) void showAccount(decodeURIComponent(id));
  };
  window.addEventListener('hashchange', route);
  route();
  void loadRecent();
}
