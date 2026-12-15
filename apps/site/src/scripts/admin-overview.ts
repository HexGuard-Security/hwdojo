import { formatDateTime } from '@hwdojo/shared/format';
import { ADMIN_SECTIONS } from '@hwdojo/shared/admin-access';
import { adminGate, adminViewer } from './admin-gate.ts';
import { setBadge } from './admin-shell.ts';
import { fill as fillIn, messages } from './session.ts';

/** /admin: shows the Overview cards this viewer's sections allow. "Needs you" cards arrive with their sections. */
const s = messages<string>('admin-messages');
// A role without the Overview (a Moderator) starts at its first section instead.
const seen = await adminViewer();
const first = 'viewer' in seen && !seen.viewer.sections.includes('overview') ? ADMIN_SECTIONS.find((x) => seen.viewer.sections.includes(x.id)) : undefined;
if (first) location.replace(first.href);
const viewer = first ? null : await adminGate(s, '/admin', 'overview');
if (viewer) {
  document.querySelector<HTMLElement>('[data-admin]')!.hidden = false;
  for (const card of document.querySelectorAll<HTMLElement>('[data-overview-card]')) {
    card.hidden = !viewer.sections.includes(card.dataset.overviewCard ?? '');
  }
}

// The metrics dashboard (#282), for those who may read metrics (Admins).
if (viewer?.sections.includes('metrics')) {
  void import('./admin-dashboard.ts').then((m) => m.startDashboard(s));
}

/**
 * "Publish failed" and "Your drafts" (#144), "Scheduled" (#150) and "Review asked" (#151) for those
 * who write content (Editors and Admins); "Waiting for your review" (#151) for Reviewers.
 */
interface Item {
  id: number;
  title: string;
  url: string;
  state: string;
  hasChanges: boolean;
  publishError: string | null;
  scheduledAt: string | null;
  reviewAsked: boolean;
  reviewAskedAt: string | null;
  reviewAskedBy: string | null;
  reviewedByViewer: boolean;
  mine: boolean;
  readOnly: boolean;
}
const writes = Boolean(viewer && (viewer.roles.includes('admin') || viewer.roles.includes('editor')));
const reviews = Boolean(viewer?.roles.includes('reviewer'));
if (viewer && (writes || reviews)) {
  const res = await fetch('/api/admin/content/items', { credentials: 'same-origin' });
  const items = res.ok ? ((await res.json()) as { items: Item[] }).items.filter((i) => !i.readOnly) : [];
  const fill = (card: string, rows: Item[], detail: (i: Item) => string | null, toEditor = false) => {
    const box = document.querySelector<HTMLElement>(`[data-content-card="${card}"]`);
    if (!box || rows.length === 0) return 0;
    box.hidden = false;
    box.querySelector('[data-count]')!.textContent = String(rows.length);
    box.querySelector('[data-list]')!.replaceChildren(
      ...rows.slice(0, 8).map((i) => {
        const li = document.createElement('li');
        const a = Object.assign(document.createElement('a'), { href: toEditor ? `/admin/content/edit?id=${i.id}` : '/admin/content', textContent: i.title });
        li.append(a);
        const why = detail(i);
        if (why) li.append(Object.assign(document.createElement('span'), { className: 'why', textContent: why }));
        return li;
      }),
    );
    return rows.length;
  };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const asked = (i: Item) => fillIn(s['admin.overview.askedBy'] ?? '', { name: i.reviewAskedBy ?? '—', when: formatDateTime(new Date(i.reviewAskedAt!), tz) });
  const byAsk = (a: Item, b: Item) => a.reviewAskedAt!.localeCompare(b.reviewAskedAt!);
  const failed = writes ? items.filter((i) => i.publishError) : [];
  const shown =
    (reviews ? fill('waiting', items.filter((i) => i.reviewAsked && !i.reviewedByViewer).sort(byAsk), asked, true) : 0) +
    (writes ? fill('review', items.filter((i) => i.reviewAsked).sort(byAsk), asked, true) : 0) +
    fill('failed', failed, (i) => i.publishError) +
    fill(
      'drafts',
      writes ? items.filter((i) => i.mine && (i.state === 'draft' || i.hasChanges)) : [],
      () => null,
    ) +
    fill(
      'scheduled',
      items.filter((i) => writes && i.scheduledAt).sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!)),
      (i) => fillIn(s['admin.content.chip.scheduled'] ?? '', { when: formatDateTime(new Date(i.scheduledAt!), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
    );
  if (writes) setBadge('content', failed.length);
  if (shown > 0) document.querySelector<HTMLElement>('[data-overview-nothing]')!.hidden = true;
}

/** "Your author name" (#155): the byline on Articles an Editor or Admin writes. */
if (viewer && (viewer.roles.includes('admin') || viewer.roles.includes('editor'))) {
  const card = document.querySelector<HTMLElement>('[data-author-card]')!;
  const input = card.querySelector<HTMLInputElement>('[data-author-name]')!;
  const status = card.querySelector<HTMLElement>('[data-author-status]')!;
  card.hidden = false;
  input.value = viewer.authorName ?? '';
  status.textContent = viewer.authorName ? '' : (s['admin.author.unset'] ?? '');
  card.querySelector<HTMLFormElement>('[data-author-form]')!.addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await fetch('/api/admin/me/author-name', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: input.value }) }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { message?: string }) : {};
    status.textContent = res?.ok ? (s['admin.author.saved'] ?? '') : (body.message ?? s['admin.error.generic'] ?? '');
  });
}

/** "Payments still pending" (#167): Purchases pending for over an hour, for Admins. */
if (viewer?.sections.includes('payments')) {
  const res = await fetch('/api/admin/payments/stuck', { credentials: 'same-origin' }).catch(() => null);
  const stuck = res?.ok ? ((await res.json()) as { purchases: { id: string; createdAt: string; email: string | null }[] }).purchases : [];
  if (stuck.length) {
    const card = document.querySelector<HTMLElement>('[data-stuck-card]')!;
    card.hidden = false;
    card.querySelector('[data-count]')!.textContent = String(stuck.length);
    card.querySelector('[data-list]')!.replaceChildren(
      ...stuck.slice(0, 5).map((p) => {
        const li = document.createElement('li');
        li.append(Object.assign(document.createElement('a'), { href: '/admin/payments?status=pending', textContent: p.email ?? p.id }), Object.assign(document.createElement('span'), { className: 'why', textContent: fillIn(s['admin.overview.stuckWhy'] ?? '', { when: formatDateTime(new Date(p.createdAt), Intl.DateTimeFormat().resolvedOptions().timeZone) }) }));
        return li;
      }),
    );
    document.querySelector<HTMLElement>('[data-overview-nothing]')!.hidden = true;
  }
}

/** "New messages" (#163): Support, for Admins; the sidebar badge counts them too. */
if (viewer?.sections.includes('support')) {
  const res = await fetch('/api/admin/support?state=new', { credentials: 'same-origin' }).catch(() => null);
  const data = res?.ok ? ((await res.json()) as { messages: { id: number; email: string; topic: string }[]; newCount: number }) : null;
  if (data) setBadge('support', data.newCount);
  if (data?.newCount) {
    const card = document.querySelector<HTMLElement>('[data-support-card]')!;
    card.hidden = false;
    card.querySelector('[data-count]')!.textContent = String(data.newCount);
    card.querySelector('[data-list]')!.replaceChildren(
      ...data.messages.slice(0, 5).map((m) => {
        const li = document.createElement('li');
        li.append(Object.assign(document.createElement('a'), { href: `/admin/support/view?id=${m.id}`, textContent: m.email }), Object.assign(document.createElement('span'), { className: 'why', textContent: m.topic }));
        return li;
      }),
    );
    document.querySelector<HTMLElement>('[data-overview-nothing]')!.hidden = true;
  }
}

/** "Search & links" (#159): broken links and missing pages, for those who use that section. */
if (viewer?.sections.includes('search')) {
  const get = async <T>(path: string): Promise<T | null> => {
    const res = await fetch(`/api/admin/search/${path}`, { credentials: 'same-origin' }).catch(() => null);
    return res?.ok ? ((await res.json()) as T) : null;
  };
  const [broken, missing] = await Promise.all([get<{ links: { url: string }[] }>('broken-links'), get<{ pages: unknown[] }>('missing-pages')]);
  const nBroken = new Set(broken?.links.map((l) => l.url)).size;
  const nMissing = missing?.pages.length ?? 0;
  const card = document.querySelector<HTMLElement>('[data-search-card]')!;
  const lines = [
    nBroken ? fillIn(s[nBroken === 1 ? 'admin.overview.broken1' : 'admin.overview.broken'] ?? '', { n: String(nBroken) }) : '',
    nMissing ? fillIn(s[nMissing === 1 ? 'admin.overview.missing1' : 'admin.overview.missing'] ?? '', { n: String(nMissing) }) : '',
  ].filter(Boolean);
  if (lines.length) {
    card.hidden = false;
    card.querySelector('[data-list]')!.replaceChildren(...lines.map((l) => Object.assign(document.createElement('li'), { textContent: l })));
    document.querySelector<HTMLElement>('[data-overview-nothing]')!.hidden = true;
  }
}
