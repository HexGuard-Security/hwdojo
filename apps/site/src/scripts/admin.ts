import { formatDate, formatDateTime } from '@hwdojo/shared/format';
import { fill, messages } from './session.ts';

/** /admin: rendered entirely from /api/admin. Every change asks for a reason. */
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
  roles: ('admin' | 'reviewer')[];
  disabled: boolean;
  emailUndeliverable: boolean;
  progress: { lessonsComplete: number; lessonsInProgress: number; labsComplete: number };
  audit: { action: string; details: { role?: string }; reason: string; at: string; actor: string }[];
}

const api = (path: string, init?: RequestInit) =>
  fetch(`/api/admin${path}`, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...init?.headers } });

const gate = $<HTMLElement>('[data-gate]');
const me = await api('/me');
if (!me.ok) {
  const code = ((await me.json().catch(() => ({}))) as { code?: string }).code;
  if (gate) {
    gate.hidden = false;
    gate.textContent = code === 'ADMIN_REQUIRED' ? t('admin.forbidden') : code === 'RECENT_SIGN_IN_REQUIRED' ? t('admin.signInAgain') : t('admin.signIn');
    if (code !== 'ADMIN_REQUIRED') {
      const a = document.createElement('a');
      a.className = 'button primary';
      a.href = `/sign-in?next=${encodeURIComponent('/admin')}`;
      a.textContent = 'Sign In';
      gate.append(' ', a);
    }
  }
} else {
  $<HTMLElement>('[data-admin]')!.hidden = false;
  const describe = (a: { action: string; details: { role?: string } }) =>
    a.action === 'role-add'
      ? t('admin.addRole', { role: t(`admin.role.${a.details.role}`) })
      : a.action === 'role-remove'
        ? t('admin.removeRole', { role: t(`admin.role.${a.details.role}`) })
        : a.action === 'disable'
          ? t('admin.disable')
          : a.action === 'enable'
            ? t('admin.enable')
            : a.action;

  const loadRecent = async () => {
    const { actions } = (await (await api('/audit')).json()) as { actions: { action: string; details: { role?: string }; reason: string; at: string; actor: string; target: string }[] };
    const list = $('[data-recent]');
    list?.replaceChildren(
      ...(actions.length
        ? actions.map((a) => {
            const li = document.createElement('li');
            li.textContent = `${formatDateTime(new Date(a.at), tz)} · ${a.actor} → ${a.target}: ${describe(a)}. “${a.reason}”`;
            return li;
          })
        : [Object.assign(document.createElement('li'), { textContent: t('admin.none') })]),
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

  const showAccount = async (id: string) => {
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
      ...(['reviewer', 'admin'] as const).map((role) => {
        const has = a.roles.includes(role);
        const label = t(has ? 'admin.removeRole' : 'admin.addRole', { role: t(`admin.role.${role}`) });
        return button(label, () => void act(a.id, label, '/roles', { role, grant: !has }));
      }),
    );
    $('[data-account-audit]')?.replaceChildren(
      ...(a.audit.length
        ? a.audit.map((e) => Object.assign(document.createElement('li'), { textContent: `${formatDateTime(new Date(e.at), tz)} · ${e.actor}: ${describe(e)}. “${e.reason}”` }))
        : [Object.assign(document.createElement('li'), { textContent: t('admin.none') })]),
    );
  };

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

  const route = () => {
    const id = /account=([^&]+)/.exec(location.hash)?.[1];
    if (id) void showAccount(decodeURIComponent(id));
  };
  window.addEventListener('hashchange', route);
  route();
  void loadRecent();
}
