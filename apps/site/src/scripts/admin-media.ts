import { formatDateTime } from '@hwdojo/shared/format';

/**
 * The media library dialog (spec #139, ticket #153): browse, search and upload images; set an
 * image's default alt text; delete ones nothing uses; and, from a figure, pick one. Thumbnails come
 * from the admin-only image address, so Draft-only images never need a public one.
 */
export interface LibraryImage {
  sha256: string;
  filename: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
  alt: string;
  uploadedBy: string | null;
  uploadedAt: string;
  usedBy: number;
  published: boolean;
  unusedSince: string | null;
}

const UNUSED_DAYS = 30;
const post = (path: string, body: unknown) =>
  fetch(`/api/admin/content${path}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
};
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function mediaLibrary(opts: { t(key: string, v?: Record<string, string>): string; canEdit: boolean; announce(message: string): void }) {
  const { t } = opts;
  const dialog = document.querySelector<HTMLDialogElement>('[data-media-dialog]')!;
  const grid = dialog.querySelector<HTMLElement>('[data-media-grid]')!;
  const search = dialog.querySelector<HTMLInputElement>('[data-media-search]')!;
  const status = dialog.querySelector<HTMLElement>('[data-media-status]')!;
  const uploadButton = dialog.querySelector<HTMLButtonElement>('[data-media-upload]')!;
  const file = dialog.querySelector<HTMLInputElement>('[data-media-file]')!;
  uploadButton.hidden = !opts.canEdit;
  dialog.querySelector<HTMLElement>('[data-media-upload-hint]')!.hidden = !opts.canEdit;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let picking: ((image: LibraryImage | null) => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const usage = (m: LibraryImage) =>
    m.unusedSince
      ? t('admin.media.unused', { when: formatDateTime(new Date(new Date(m.unusedSince).getTime() + UNUSED_DAYS * 86_400_000), tz) })
      : m.usedBy === 0
        ? t('admin.media.notUsed')
        : [m.usedBy === 1 ? t('admin.media.usedBy1') : t('admin.media.usedBy', { n: String(m.usedBy) }), m.published ? '' : t('admin.media.draftOnly')].filter(Boolean).join('. ');

  const card = (m: LibraryImage) => {
    const id = `alt-${m.sha256.slice(0, 12)}`;
    const li = el('li', { className: 'media-card' });
    li.dataset.sha = m.sha256;
    const img = el('img', { src: `/api/admin/content/images/${m.sha256}`, alt: '', loading: 'lazy', decoding: 'async' });
    const name = el('p', { className: 'media-name', textContent: m.filename });
    const meta = el('p', { className: 'media-meta', textContent: [m.width && m.height ? `${m.width} × ${m.height}` : '', m.type.toUpperCase(), sizeText(m.size)].filter(Boolean).join(', ') });
    const use = el('p', { className: 'media-meta', textContent: usage(m) });
    const altLabel = el('label', { htmlFor: id, textContent: t('admin.media.alt') });
    const alt = el('input', { id, value: m.alt, maxLength: 300, readOnly: !opts.canEdit });
    alt.addEventListener('change', async () => {
      const res = await post(`/media/${m.sha256}/alt`, { alt: alt.value }).catch(() => null);
      status.textContent = res?.ok ? t('admin.media.altSaved') : t('admin.media.error.failed');
      if (res?.ok) m.alt = alt.value.trim();
    });
    const actions = el('div', { className: 'media-actions' });
    if (picking) {
      const b = el('button', { type: 'button', className: 'button primary', textContent: t('admin.media.use') });
      b.setAttribute('aria-describedby', `${id}-name`);
      b.addEventListener('click', () => finish(m));
      actions.append(b);
    }
    if (opts.canEdit && m.usedBy === 0) {
      const d = el('button', { type: 'button', className: 'button', textContent: t('admin.media.delete') });
      d.setAttribute('aria-describedby', `${id}-name`);
      d.addEventListener('click', async () => {
        const res = await post(`/media/${m.sha256}/delete`, {}).catch(() => null);
        const code = res && !res.ok ? (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
        status.textContent = res?.ok ? t('admin.media.deleted', { name: m.filename }) : (code === 'IN_USE' ? t('admin.media.error.IN_USE') : t('admin.media.error.failed'));
        if (res?.ok) li.remove();
      });
      actions.append(d);
    }
    name.id = `${id}-name`;
    li.append(el('div', { className: 'media-thumb' }, img), name, meta, use, altLabel, alt, actions);
    return li;
  };

  const load = async () => {
    const q = search.value.trim();
    grid.setAttribute('aria-busy', 'true');
    const res = await fetch(`/api/admin/content/media?q=${encodeURIComponent(q)}`, { credentials: 'same-origin' }).catch(() => null);
    const images = res?.ok ? ((await res.json()) as { images: LibraryImage[] }).images : [];
    grid.setAttribute('aria-busy', 'false');
    grid.replaceChildren(...(images.length ? images.map(card) : [el('li', { className: 'hint', textContent: q ? t('admin.media.noMatch', { q }) : t('admin.media.none') })]));
  };
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), 250);
  });

  uploadButton.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    status.textContent = t('admin.media.uploading', { name: chosen.name });
    const res = await fetch(`/api/admin/content/media?name=${encodeURIComponent(chosen.name)}`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream' }, body: chosen }).catch(() => null);
    if (!res?.ok) {
      const code = res ? (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
      status.textContent = code === 'TOO_LARGE' ? t('admin.editor.uploadLarge') : code === 'BAD_IMAGE' ? t('admin.editor.uploadBad') : t('admin.media.error.failed');
      return;
    }
    status.textContent = t('admin.media.uploaded', { name: chosen.name });
    opts.announce(status.textContent);
    search.value = '';
    await load();
  });

  const finish = (image: LibraryImage | null) => {
    const done = picking;
    picking = null;
    if (dialog.open) dialog.close();
    done?.(image);
  };
  dialog.addEventListener('close', () => finish(null));

  return {
    /** Opens the library to pick an image; null if closed without one. */
    pick(): Promise<LibraryImage | null> {
      return new Promise((resolve) => {
        picking = resolve;
        status.textContent = '';
        dialog.showModal();
        search.focus();
        void load();
      });
    },
  };
}
