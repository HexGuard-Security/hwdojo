import { formatDateTime } from '@hwdojo/shared/format';
import { adminGate } from './admin-gate.ts';
import { setBadge } from './admin-shell.ts';
import { fill as fillIn, messages } from './session.ts';

/** /admin: shows the Overview cards this viewer's sections allow. "Needs you" cards arrive with their sections. */
const s = messages<string>('admin-messages');
const viewer = await adminGate(s, '/admin', 'overview');
if (viewer) {
  document.querySelector<HTMLElement>('[data-admin]')!.hidden = false;
  for (const card of document.querySelectorAll<HTMLElement>('[data-overview-card]')) {
    card.hidden = !viewer.sections.includes(card.dataset.overviewCard ?? '');
  }
}

/** "Publish failed" and "Your drafts" (#144) and "Scheduled" (#150), for those who write content (Editors and Admins). */
interface Item {
  id: number;
  title: string;
  url: string;
  state: string;
  hasChanges: boolean;
  publishError: string | null;
  scheduledAt: string | null;
  mine: boolean;
  readOnly: boolean;
}
if (viewer && (viewer.roles.includes('admin') || viewer.roles.includes('editor'))) {
  const res = await fetch('/api/admin/content/items', { credentials: 'same-origin' });
  const items = res.ok ? ((await res.json()) as { items: Item[] }).items.filter((i) => !i.readOnly) : [];
  const fill = (card: string, rows: Item[], detail: (i: Item) => string | null) => {
    const box = document.querySelector<HTMLElement>(`[data-content-card="${card}"]`);
    if (!box || rows.length === 0) return 0;
    box.hidden = false;
    box.querySelector('[data-count]')!.textContent = String(rows.length);
    box.querySelector('[data-list]')!.replaceChildren(
      ...rows.slice(0, 8).map((i) => {
        const li = document.createElement('li');
        const a = Object.assign(document.createElement('a'), { href: '/admin/content', textContent: i.title });
        li.append(a);
        const why = detail(i);
        if (why) li.append(Object.assign(document.createElement('span'), { className: 'why', textContent: why }));
        return li;
      }),
    );
    return rows.length;
  };
  const failed = items.filter((i) => i.publishError);
  const shown =
    fill('failed', failed, (i) => i.publishError) +
    fill(
      'drafts',
      items.filter((i) => i.mine && (i.state === 'draft' || i.hasChanges)),
      () => null,
    ) +
    fill(
      'scheduled',
      items.filter((i) => i.scheduledAt).sort((a, b) => a.scheduledAt!.localeCompare(b.scheduledAt!)),
      (i) => fillIn(s['admin.content.chip.scheduled'] ?? '', { when: formatDateTime(new Date(i.scheduledAt!), Intl.DateTimeFormat().resolvedOptions().timeZone) }),
    );
  setBadge('content', failed.length);
  if (shown > 0) document.querySelector<HTMLElement>('[data-overview-nothing]')!.hidden = true;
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
