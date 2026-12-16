import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { threadIdOf } from './forum-ref.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/community (plan 3a): the HW101 forum's report queue, Member and thread tools, the record, and
 * (Admins only) invites. Every action asks for a reason first. Reported posts are shown as text and
 * their links listed, never rendered: the admin is the last place to run what a Member wrote.
 */
interface QueueItem {
  post: { id: number; bodyHtml: string; author: string | null; hidden: boolean; deleted: boolean; createdAt: string };
  thread: { id: number; title: string; url: string; category: string; locked: boolean };
  reports: { id: number; reason: string; note: string; reporter: string | null; createdAt: string }[];
}
interface Action {
  action: string;
  reason: string;
  actor: string;
  target: string | null;
  postId: number | null;
  threadId: number | null;
  at: string;
}

const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const when = (iso: string) => formatDateTime(new Date(iso), tz);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
};
const status = () => $<HTMLElement>('[data-community-status]');
const api = async <T>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; body: T & { code?: string } }> => {
  const res = await fetch(`/api/admin/community${path}`, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...init.headers } }).catch(() => null);
  return { ok: Boolean(res?.ok), body: ((await res?.json().catch(() => ({}))) ?? {}) as T & { code?: string } };
};

/** What a post says, as text, and where its links go: parsed without running anything. */
function postText(html: string): { text: string; links: string[] } {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const links = [...doc.querySelectorAll('a[href]')].map((a) => a.getAttribute('href') ?? '');
  for (const br of doc.querySelectorAll('p, li, h3, h4, pre, blockquote, tr')) br.append('\n');
  return { text: (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim(), links };
}

/** Asks for a reason (and days or a category) in the dialog; null when cancelled. */
function ask(title: string, extra: 'days' | 'category' | null = null): Promise<{ reason: string; days?: number | null; category?: string } | null> {
  const dialog = $<HTMLDialogElement>('[data-reason-dialog]');
  const form = $<HTMLFormElement>('[data-reason-form]');
  $<HTMLElement>('[data-reason-title]').textContent = title;
  $<HTMLElement>('[data-days-field]').hidden = extra !== 'days';
  $<HTMLElement>('[data-category-field]').hidden = extra !== 'category';
  form.reset();
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener(
      'close',
      () => {
        if (dialog.returnValue !== 'ok') return resolve(null);
        const data = new FormData(form);
        const reason = String(data.get('reason') ?? '').trim();
        const days = String(data.get('days'));
        resolve({ reason, ...(extra === 'days' ? { days: days === 'null' ? null : Number(days) } : {}), ...(extra === 'category' ? { category: String(data.get('category')) } : {}) });
      },
      { once: true },
    );
  });
}

async function act(title: string, path: string, extra: 'days' | 'category' | null = null) {
  const answer = await ask(title, extra);
  if (!answer) return;
  const res = await api(path, { method: 'POST', body: JSON.stringify(answer) });
  status().textContent = res.ok ? t('admin.community.done') : res.body.code === 'STAFF' ? t('admin.community.staff') : t('admin.community.failed', { code: res.body.code ?? 'ERROR' });
  await Promise.all([loadQueue(), loadRecord()]);
}

const button = (label: string, run: () => void) => {
  const b = el('button', { className: 'button', type: 'button', textContent: label });
  b.addEventListener('click', run);
  return b;
};

async function loadQueue() {
  const list = $<HTMLElement>('[data-queue]');
  const { ok, body } = await api<{ items: QueueItem[] }>('/reports');
  list.setAttribute('aria-busy', 'false');
  if (!ok) return void list.replaceChildren(el('li', { className: 'muted', textContent: t('admin.search.loadFailed') }));
  if (!body.items.length) return void list.replaceChildren(el('li', { className: 'muted', textContent: t('admin.community.queueEmpty') }));
  list.replaceChildren(
    ...body.items.map(({ post, thread, reports }) => {
      const { text, links } = postText(post.bodyHtml);
      const author = post.author ? `@${post.author}` : t('admin.community.deletedMember');
      const heading = el('h3', {}, t('admin.community.postBy', { who: author, thread: thread.title }));
      if (post.hidden) heading.append(el('span', { className: 'tag', textContent: t('admin.community.hidden') }));
      if (thread.locked) heading.append(el('span', { className: 'tag', textContent: t('admin.community.locked') }));
      return el(
        'li',
        {},
        heading,
        el('p', { className: 'post-text', textContent: text }),
        ...(links.length ? [el('p', { className: 'hint' }, t('admin.community.links'), ' ', links.join(' · '))] : []),
        el(
          'ul',
          { className: 'hint' },
          ...reports.map((r) =>
            el('li', {}, t('admin.community.reportedBy', { reason: r.reason, who: r.reporter ? `@${r.reporter}` : t('admin.community.someone'), when: when(r.createdAt) }), r.note ? ` — “${r.note}”` : ''),
          ),
        ),
        el(
          'div',
          { className: 'actions' },
          el('a', { className: 'button', href: thread.url, target: '_blank', rel: 'noopener', textContent: t('admin.community.open') }),
          post.hidden
            ? button(t('admin.community.unhide'), () => void act(t('admin.community.unhide'), `/posts/${post.id}/unhide`))
            : button(t('admin.community.hide'), () => void act(t('admin.community.hide'), `/posts/${post.id}/hide`)),
          button(t('admin.community.dismiss'), () => void act(t('admin.community.dismiss'), `/posts/${post.id}/dismiss`)),
          thread.locked
            ? button(t('admin.community.unlock'), () => void act(t('admin.community.unlock'), `/threads/${thread.id}/unlock`))
            : button(t('admin.community.lock'), () => void act(t('admin.community.lock'), `/threads/${thread.id}/lock`)),
          ...(post.author ? [button(t('admin.community.suspend'), () => void act(t('admin.community.suspend'), `/members/${post.author}/suspend`, 'days'))] : []),
        ),
      );
    }),
  );
}

async function loadRecord() {
  const body = $<HTMLElement>('[data-record]');
  const res = await api<{ actions: Action[] }>('/actions');
  body.setAttribute('aria-busy', 'false');
  if (!res.ok) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t('admin.search.loadFailed') })));
  if (!res.body.actions.length) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: t('admin.community.recordEmpty') })));
  body.replaceChildren(
    ...res.body.actions.map((a) =>
      el(
        'tr',
        {},
        el('td', { textContent: when(a.at) }),
        el('td', { textContent: a.actor }),
        el('td', { textContent: a.action }),
        el('td', { textContent: [a.target ? `@${a.target}` : '', a.threadId ? `thread ${a.threadId}` : '', a.postId ? `post ${a.postId}` : ''].filter(Boolean).join(' · ') }),
        el('td', { textContent: a.reason }),
      ),
    ),
  );
}

async function showMember(handle: string) {
  const box = $<HTMLElement>('[data-member]');
  const res = await api<{ member: { handle: string; displayName: string; joinedAt: string }; suspension: { until: string | null; reason: string } | null; actions: Action[] }>(
    `/members/${encodeURIComponent(handle)}`,
  );
  if (!res.ok) return void box.replaceChildren(el('p', { className: 'muted', textContent: t('admin.community.notFound') }));
  const { member, suspension } = res.body;
  const state = suspension
    ? t(suspension.until ? 'admin.community.suspendedUntil' : 'admin.community.suspendedForever', { when: suspension.until ? when(suspension.until) : '', reason: suspension.reason })
    : t('admin.community.notSuspended');
  const refresh = async () => {
    await showMember(member.handle);
    await loadRecord();
  };
  box.replaceChildren(
    el('h3', {}, `${member.displayName} (@${member.handle})`),
    el('p', { className: 'hint', textContent: t('admin.community.joined', { when: when(member.joinedAt) }) }),
    el('p', { textContent: state }),
    el(
      'div',
      { className: 'actions' },
      button(t('admin.community.suspend'), () => void act(t('admin.community.suspend'), `/members/${member.handle}/suspend`, 'days').then(refresh)),
      ...(suspension ? [button(t('admin.community.unsuspend'), () => void act(t('admin.community.unsuspend'), `/members/${member.handle}/unsuspend`).then(refresh))] : []),
    ),
  );
}

async function loadInvites() {
  const body = $<HTMLElement>('[data-invites]');
  const res = await api<{ invites: { email: string; message: string; createdAt: string }[] }>('/invites');
  body.setAttribute('aria-busy', 'false');
  if (!res.ok) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 3, className: 'muted', textContent: t('admin.search.loadFailed') })));
  if (!res.body.invites.length) return void body.replaceChildren(el('tr', {}, el('td', { colSpan: 3, className: 'muted', textContent: t('admin.community.invitesEmpty') })));
  body.replaceChildren(
    ...res.body.invites.map((i) => el('tr', {}, el('td', { textContent: when(i.createdAt) }), el('td', { textContent: i.email }), el('td', { className: 'post-text', textContent: i.message }))),
  );
}

const viewer = await adminGate(s, '/admin/community', 'community');
if (viewer) {
  for (const section of document.querySelectorAll<HTMLElement>('[data-admin]')) section.hidden = false;
  $<HTMLFormElement>('[data-member-form]').addEventListener('submit', (event) => {
    event.preventDefault();
    void showMember($<HTMLInputElement>('#member-handle').value.trim().replace(/^@/, ''));
  });
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-thread-act]')) {
    b.addEventListener('click', () => {
      const ref = $<HTMLInputElement>('#thread-ref').value.trim();
      const id = threadIdOf(ref);
      if (!id) return void $<HTMLInputElement>('#thread-ref').focus();
      const kind = b.dataset.threadAct as 'lock' | 'unlock' | 'move';
      void act(b.textContent ?? kind, `/threads/${id}/${kind}`, kind === 'move' ? 'category' : null);
    });
  }
  await Promise.all([loadQueue(), loadRecord()]);
  if (viewer.roles.includes('admin')) {
    for (const section of document.querySelectorAll<HTMLElement>('[data-admin-only]')) section.hidden = false;
    await loadInvites();
  }
}
