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
