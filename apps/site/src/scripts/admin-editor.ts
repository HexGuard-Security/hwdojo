import { type HwdojoEditor, mountEditor } from '@hwdojo/editor';
import { defaultSearchTitle } from '@hwdojo/content/model';
import { formatDateTime } from '@hwdojo/shared/format';
import { type Checkpoint, mountCheckpoint } from './admin-checkpoint.ts';
import { adminGate } from './admin-gate.ts';
import { mediaLibrary } from './admin-media.ts';
import { publishDialog } from './admin-publish.ts';
import { searchResultEditor } from './admin-search-result.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/content/edit?id=… (spec #139, ticket #145): a Lesson's or Path's page in the block editor.
 * Every change autosaves to the item's working Revision; the live page changes only on Publish.
 */
interface Item {
  id: number;
  kind: 'path' | 'lesson' | 'article' | 'term' | 'lab';
  url: string;
  state: 'draft' | 'published' | 'retired';
  hasChanges: boolean;
  publishing: string | null;
  slug: string;
  /** Has been live: a new address redirects the old one (#158). */
  everPublished: boolean;
  /** Publish at… (#150): when the unpublished changes publish by themselves. */
  scheduledAt: string | null;
  fields: {
    title: string | null;
    summary: string | null;
    minutes?: number | null;
    searchTitle: string | null;
    searchDescription: string | null;
    hideFromSearch: boolean | null;
    /** Articles (#155). */
    cover?: string | null;
    coverAlt?: string | null;
    related?: string[];
    /** Glossary terms (#156). */
    aka?: string[];
    definition?: string | null;
    /** Labs (#152). */
    learn?: string[] | null;
  };
  /** Labs (#152): free or paid (an Admin action), the package in git, and its Steps' text. */
  access?: 'free' | 'paid';
  labPackage?: { present: boolean; board: string; tools: string[] };
  steps?: { slug: string; title: string; hints: string[]; body: string }[];
  /** A Lesson's Path title, for its default search title. */
  pathTitle: string | null;
  body: string;
  checkpoint: Checkpoint;
  /** A Checkpoint file the editor couldn't read: shown, not editable here. */
  checkpointText?: string;
  media: { file: string; sha256: string }[];
  canEdit: boolean;
  lock: LockState;
}
interface Thread {
  review: { askedAt: string; askedBy: string } | null;
  comments: { id: number; author: string; body: string; createdAt: string }[];
}
type LockState = { held: true } | { held: false; holder: { id: string; name: string }; activeAt: string; takeOverAt: string };

const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const api = (path: string, init?: RequestInit) => fetch(`/api/admin/content${path}`, { credentials: 'same-origin', ...init });
const postJson = (path: string, body: unknown) => api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const id = Number(new URLSearchParams(location.search).get('id'));
const viewer = await adminGate(s, location.pathname + location.search, 'content');
$<HTMLElement>('[data-loading]').hidden = true;

if (viewer) {
  const res = Number.isSafeInteger(id) && id > 0 ? await api(`/items/${id}`) : null;
  if (!res?.ok) {
    const gate = $<HTMLElement>('[data-gate]');
    gate.hidden = false;
    gate.textContent = t('admin.editor.notFound');
  } else await open((await res.json()) as Item);
}

async function open(first: Item) {
  let item = first;
  const page = $<HTMLElement>('[data-editor-page]');
  const status = $<HTMLElement>('[data-save-status]');
  const notice = $<HTMLElement>('[data-notice]');
  const altWarning = $<HTMLElement>('[data-alt-warning]');
  const announcer = $<HTMLElement>('[data-announce]');
  const fieldEls = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-field]')];
  const field = (name: string) => fieldEls.find((f) => f.dataset.field === name)!;
  let media = new Map(item.media.map((m) => [m.file, m.sha256]));
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  /** Redraws an Article's cover and Related fields when editability changes (set once they exist). */
  let redrawArticle: (() => void) | undefined;

  // ---- Ask for review and comments (#151): beside the page, in the same side column as Search & sharing ----
  const loadThread = async (): Promise<Thread | null> => {
    const r = await api(`/items/${item.id}/comments`).catch(() => null);
    return r?.ok ? ((await r.json()) as Thread) : null;
  };
  let thread: Thread = (await loadThread()) ?? { review: null, comments: [] };
  const reviewPanel = $<HTMLElement>('[data-review-panel]');
  const commentsToggle = $<HTMLButtonElement>('[data-comments-toggle]');
  const syncSide = () => $<HTMLElement>('[data-work]').classList.toggle('with-panel', !reviewPanel.hidden || !$<HTMLElement>('[data-search-panel]').hidden);
  const showComments = (open: boolean) => {
    reviewPanel.hidden = !open;
    commentsToggle.setAttribute('aria-expanded', String(open));
    syncSide();
  };
  commentsToggle.addEventListener('click', () => showComments(commentsToggle.getAttribute('aria-expanded') !== 'true'));
  function drawReview() {
    const n = thread.comments.length;
    commentsToggle.textContent = n ? t('admin.review.panelCount', { n: String(n) }) : t('admin.review.panel');
    $<HTMLElement>('[data-review-chip]').hidden = !thread.review || item.state === 'draft';
    const open = $<HTMLElement>('[data-review-open]');
    open.hidden = !thread.review;
    open.textContent = thread.review ? t('admin.review.open', { name: thread.review.askedBy || '—', when: formatDateTime(new Date(thread.review.askedAt), tz) }) : '';
    $<HTMLButtonElement>('[data-ask-review]').hidden = !(item.canEdit && !thread.review && !item.publishing && item.state !== 'retired' && (item.state === 'draft' || item.hasChanges));
    const list = $<HTMLElement>('[data-comments]');
    list.replaceChildren(
      ...(n
        ? thread.comments.map((c) => {
            const li = document.createElement('li');
            const who = Object.assign(document.createElement('span'), { className: 'who', textContent: c.author || '—' });
            who.append(' ', Object.assign(document.createElement('time'), { className: 'when', dateTime: c.createdAt, textContent: formatDateTime(new Date(c.createdAt), tz) }));
            li.append(who, Object.assign(document.createElement('p'), { className: 'text', textContent: c.body }));
            return li;
          })
        : [Object.assign(document.createElement('li'), { className: 'hint', textContent: t('admin.review.none') })]),
    );
  }
  const commentBody = $<HTMLTextAreaElement>('[data-comment-body]');
  const commentError = $<HTMLElement>('[data-comment-error]');
  $<HTMLFormElement>('[data-comment-form]').addEventListener('submit', async (e) => {
    e.preventDefault();
    commentError.textContent = '';
    if (!commentBody.value.trim()) {
      commentError.textContent = t('admin.review.error.EMPTY');
      commentBody.focus();
      return;
    }
    const send = $<HTMLButtonElement>('[data-comment-send]');
    send.disabled = true;
    const r = await postJson(`/items/${item.id}/comments`, { body: commentBody.value }).catch(() => null);
    send.disabled = false;
    if (!r?.ok) {
      const code = r ? (((await r.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
      commentError.textContent = s[`admin.review.error.${code}`] ?? t('admin.review.error.failed');
      return;
    }
    commentBody.value = '';
    thread = (await loadThread()) ?? thread;
    drawReview();
    $<HTMLElement>('[data-announce]').textContent = t('admin.review.posted');
  });
  const reviewDialog = $<HTMLDialogElement>('[data-review-dialog]');
  const reviewError = $<HTMLElement>('[data-review-error]');
  $<HTMLButtonElement>('[data-ask-review]').addEventListener('click', () => {
    reviewError.textContent = '';
    $<HTMLTextAreaElement>('[data-review-note]').value = '';
    reviewDialog.showModal();
  });
  $<HTMLButtonElement>('[data-review-send]').addEventListener('click', async (e) => {
    e.preventDefault();
    const go = e.currentTarget as HTMLButtonElement;
    go.disabled = true;
    // Ask about what's saved: send any pending edits first.
    await saveNow();
    const r = await postJson(`/items/${item.id}/review`, { message: $<HTMLTextAreaElement>('[data-review-note]').value || null }).catch(() => null);
    go.disabled = false;
    const result = r ? ((await r.json().catch(() => ({}))) as { code?: string; notified?: number }) : {};
    if (!r?.ok) {
      reviewError.textContent = s[`admin.review.error.${result.code ?? ''}`] ?? t('admin.review.error.failed');
      return;
    }
    reviewDialog.close();
    thread = (await loadThread()) ?? thread;
    drawHead();
    showComments(true);
    status.textContent = result.notified === 1 ? t('admin.review.asked1') : t('admin.review.asked', { n: String(result.notified ?? 0) });
  });

  // ---- Search & sharing (#157): a side panel beside the page, never over Preview and Publish ----
  let search: ReturnType<typeof searchResultEditor> | undefined;
  const hide = $<HTMLInputElement>('[data-hide-from-search]');
  const panel = $<HTMLElement>('[data-search-panel]');
  const searchToggle = $<HTMLButtonElement>('[data-search-toggle]');
  const searchDefaults = () => ({
    title: defaultSearchTitle(field('title').value.trim() || item.fields.title || '', item.kind === 'lesson' ? (item.pathTitle ?? undefined) : undefined),
    description: item.kind === 'term' ? $<HTMLTextAreaElement>('[data-definition]').value.trim() : field('summary').value.trim(),
  });
  const drawShare = () => {
    const v = search?.value();
    const d = searchDefaults();
    $('[data-share-title]').textContent = v?.title ?? d.title;
    $('[data-share-desc]').textContent = v?.description ?? d.description;
  };
  const mountSearch = () => {
    search = searchResultEditor({
      root: $<HTMLElement>('[data-search-result]'),
      id: 'search',
      url: item.url,
      title: item.fields.searchTitle,
      description: item.fields.searchDescription,
      defaults: searchDefaults,
      t,
      onInput: () => {
        drawShare();
        changed();
      },
    });
    hide.checked = Boolean(item.fields.hideFromSearch);
    search.setReadOnly(!editable());
    drawShare();
  };
  const showPanel = (open: boolean) => {
    panel.hidden = !open;
    searchToggle.setAttribute('aria-expanded', String(open));
    syncSide();
    // The live card (built with the site), not a preview build: opening the panel stays instant.
    // A Draft has none yet, so it shows the site's card until it's Published.
    if (open) $<HTMLImageElement>('[data-share-image]').src = item.state === 'draft' ? '/og/site.png' : `/og${item.url}.png`;
    try {
      localStorage.setItem('hwdojo.admin.searchPanel', open ? '1' : '');
    } catch {
      // Remembering is a convenience only.
    }
  };
  searchToggle.addEventListener('click', () => showPanel(searchToggle.getAttribute('aria-expanded') !== 'true'));

  // ---- the soft lock (#148): one writer at a time ----
  let lock: LockState = item.lock;
  const postLock = async (path: 'lock' | 'lock/take-over'): Promise<LockState | null> => {
    const r = await postJson(`/items/${item.id}/${path}`, {}).catch(() => null);
    return r?.ok ? ((await r.json()) as LockState) : null;
  };
  if (item.canEdit && item.state !== 'retired' && !item.publishing) lock = (await postLock('lock')) ?? lock;
  const lockBox = $<HTMLElement>('[data-lock]');
  const takeOver = $<HTMLButtonElement>('[data-take-over]');
  const drawLock = () => {
    lockBox.hidden = lock.held || !item.canEdit;
    if (lock.held) return;
    const at = new Date(lock.takeOverAt);
    const open = Date.now() >= at.getTime();
    $('[data-lock-text]').textContent = t(open ? 'admin.lock.quiet' : 'admin.lock.editing', { name: lock.holder.name, time: at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    takeOver.disabled = !open;
  };

  const editable = () => item.canEdit && item.state !== 'retired' && !item.publishing && lock.held;
  const drawHead = () => {
    $('[data-heading]').textContent = field('title').value || item.fields.title || '';
    document.title = `${field('title').value || item.fields.title} · ${t('admin.editor.page')} · hwdojo`;
    const chip = item.state === 'retired' ? 'retired' : item.state === 'draft' ? (thread.review ? 'review' : 'draft') : item.hasChanges ? 'changes' : 'published';
    $('[data-chip]').textContent = item.publishing ? t('admin.content.chip.publishing') : t(`admin.content.chip.${chip}`);
    const live = $<HTMLAnchorElement>('[data-live]');
    live.hidden = item.state !== 'published';
    live.href = item.url;
    live.textContent = t('admin.content.view');
    $<HTMLButtonElement>('[data-publish]').hidden = !(item.canEdit && !item.publishing && item.state !== 'retired' && (item.state === 'draft' || item.hasChanges));
    const scheduled = $<HTMLElement>('[data-scheduled]');
    scheduled.hidden = !item.scheduledAt || Boolean(item.publishing);
    scheduled.textContent = item.scheduledAt ? t('admin.content.chip.scheduled', { when: formatDateTime(new Date(item.scheduledAt), Intl.DateTimeFormat().resolvedOptions().timeZone) }) : '';
    $<HTMLButtonElement>('[data-cancel-schedule]').hidden = scheduled.hidden || !item.canEdit;
    $('[data-address]').textContent = item.url;
    $<HTMLButtonElement>('[data-change-address]').hidden = !editable() || item.kind === 'lab';
    notice.hidden = editable() || (item.canEdit && !lock.held);
    notice.textContent = !item.canEdit ? t('admin.editor.readOnly') : item.state === 'retired' ? t('admin.editor.retired') : t('admin.editor.publishingLock');
    for (const f of fieldEls) f.readOnly = !editable();
    search?.setReadOnly(!editable());
    hide.disabled = !editable();
    for (const i of document.querySelectorAll<HTMLInputElement>('[data-path-icon]')) i.disabled = !editable();
    $<HTMLElement>('[data-keys-hint]').hidden = !editable();
    drawReview();
    redrawArticle?.();
  };

  field('title').value = item.fields.title ?? '';
  field('summary').value = item.fields.summary ?? '';
  $<HTMLElement>('[data-minutes-row]').hidden = item.kind !== 'lesson' && item.kind !== 'lab';
  // A Path's icon (its card): one of the drawn set; a Path without one shows the chip.
  $<HTMLElement>('[data-icon-row]').hidden = item.kind !== 'path';
  const iconInputs = [...document.querySelectorAll<HTMLInputElement>('[data-path-icon]')];
  for (const input of iconInputs) input.checked = input.value === ((item.fields as { icon?: string }).icon ?? 'chip');
  if (item.kind === 'lesson' || item.kind === 'lab') field('minutes').value = String(item.fields.minutes ?? '');
  const count = () => ($('[data-summary-count]').textContent = t('admin.editor.summaryCount', { n: String(field('summary').value.length) }));
  count();
  drawHead();
  drawLock();
  mountSearch();
  let remembered = false;
  try {
    remembered = localStorage.getItem('hwdojo.admin.searchPanel') === '1';
  } catch {
    // Private windows may refuse storage.
  }
  showPanel(remembered);
  // Open for Reviewers, who come to comment; writers open it from "Comments (n)" so the page stays first.
  showComments(!item.canEdit);
  // Shown only now, with its fields filled and the lock settled, so nothing typed is overwritten.
  page.hidden = false;

  // ---- Articles (#155): a cover from the media library, and the Related list ----
  let cover: string | null = item.fields.cover ?? null;
  let related: string[] = [...(item.fields.related ?? [])];
  const coverAlt = $<HTMLInputElement>('[data-cover-alt]');
  const relatedTitles = new Map<string, { title: string; kind: string }>();
  // ---- Labs (#152): the text is edited here; the package (Board, Steps…) is in git ----
  const learn = $<HTMLTextAreaElement>('[data-learn]');
  const stepInputs: { slug: string; title: HTMLInputElement; body: HTMLTextAreaElement; hints: HTMLTextAreaElement }[] = [];
  const labSteps = () => stepInputs.map((st) => ({ slug: st.slug, title: st.title.value.trim(), body: st.body.value, hints: st.hints.value.split('\n').map((h) => h.trim()).filter(Boolean) }));
  if (item.kind === 'lab') {
    $<HTMLElement>('[data-lab-fields]').hidden = false;
    $<HTMLElement>('[data-steps-section]').hidden = false;
    searchToggle.hidden = true;
    learn.value = (item.fields.learn ?? []).join('\n');
    learn.addEventListener('input', () => changed());
    const pkg = item.labPackage;
    $('[data-package]').textContent = pkg?.present ? t('admin.lab.package', { board: pkg.board, tools: pkg.tools.join(', ') || '—' }) : t('admin.lab.noPackage');
    const list = $<HTMLElement>('[data-steps]');
    for (const [n, step] of (item.steps ?? []).entries()) {
      const id = `step-${step.slug}`;
      const make = <K extends 'input' | 'textarea'>(tag: K, suffix: string, label: string, value: string, extra: Record<string, unknown> = {}) => {
        const control = Object.assign(document.createElement(tag), { id: `${id}-${suffix}`, value, ...extra });
        control.addEventListener('input', () => changed());
        return [Object.assign(document.createElement('label'), { htmlFor: control.id, textContent: label }), control] as const;
      };
      const [titleLabel, title] = make('input', 'title', t('admin.lab.stepTitle'), step.title, { maxLength: 200 });
      const [bodyLabel, body] = make('textarea', 'body', t('admin.lab.stepBody'), step.body, { className: 'body', rows: 8, spellcheck: true });
      const [hintsLabel, hints] = make('textarea', 'hints', t('admin.lab.stepHints'), step.hints.join('\n'), { rows: 3 });
      const fieldset = document.createElement('fieldset');
      fieldset.append(Object.assign(document.createElement('legend'), { textContent: t('admin.lab.step', { n: String(n + 1), slug: step.slug }) }), titleLabel, title, bodyLabel, body, hintsLabel, hints);
      const li = document.createElement('li');
      li.append(fieldset);
      list.append(li);
      stepInputs.push({ slug: step.slug, title: title as HTMLInputElement, body: body as HTMLTextAreaElement, hints: hints as HTMLTextAreaElement });
    }
    const drawAccess = () => {
      $('[data-access]').textContent = t(item.access === 'paid' ? 'admin.lab.paid' : 'admin.lab.free');
      $<HTMLButtonElement>('[data-change-access]').hidden = !viewer!.roles.includes('admin') || item.state === 'retired' || Boolean(item.publishing);
    };
    const drawLabEditable = () => {
      learn.readOnly = !editable();
      for (const st of stepInputs) for (const c of [st.title, st.body, st.hints]) c.readOnly = !editable();
      drawAccess();
    };
    const before = redrawArticle;
    redrawArticle = () => {
      before?.();
      drawLabEditable();
    };
    drawLabEditable();
    const dialog = $<HTMLDialogElement>('[data-access-dialog]');
    const choice = $<HTMLSelectElement>('[data-access-choice]');
    const why = $<HTMLInputElement>('[data-access-reason]');
    const problem = $<HTMLElement>('[data-access-error]');
    $<HTMLButtonElement>('[data-change-access]').addEventListener('click', () => {
      choice.value = item.access === 'paid' ? 'free' : 'paid';
      why.value = '';
      problem.textContent = '';
      dialog.showModal();
    });
    $<HTMLButtonElement>('[data-access-go]').addEventListener('click', async (e) => {
      e.preventDefault();
      if (why.value.trim().length < 3) {
        problem.textContent = t('admin.reasonRequired');
        why.focus();
        return;
      }
      const r = await postJson(`/items/${item.id}/access`, { access: choice.value, reason: why.value.trim() }).catch(() => null);
      if (!r?.ok) {
        const code = r ? (((await r.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
        problem.textContent = s[`admin.content.error.${code}`] ?? t('admin.error.generic');
        return;
      }
      dialog.close();
      await reload();
      status.textContent = t('admin.lab.accessChanged', { access: t(choice.value === 'paid' ? 'admin.lab.paid' : 'admin.lab.free') });
    });
  }

  // Glossary terms (#156): a definition and other names instead of a summary; Related as Articles have it.
  const definition = $<HTMLTextAreaElement>('[data-definition]');
  const aka = $<HTMLInputElement>('[data-aka]');
  if (item.kind === 'term') {
    $<HTMLElement>('[data-summary-row]').hidden = true;
    $<HTMLElement>('[data-term-fields]').hidden = false;
    $<HTMLElement>('[data-cover-field]').hidden = true;
    definition.value = item.fields.definition ?? '';
    aka.value = (item.fields.aka ?? []).join(', ');
    for (const f of [definition, aka])
      f.addEventListener('input', () => {
        search?.refresh();
        drawShare();
        changed();
      });
  }
  if (item.kind === 'article' || item.kind === 'term') {
    $<HTMLElement>('[data-article-fields]').hidden = false;
    coverAlt.value = item.fields.coverAlt ?? '';
    const li = (...children: (Node | string)[]) => {
      const node = document.createElement('li');
      node.append(...children);
      return node;
    };
    const span = (className: string, text: string) => Object.assign(document.createElement('span'), { className, textContent: text });
    const findLinks = async (q: string) => {
      const r = await api(`/links?q=${encodeURIComponent(q)}`).catch(() => null);
      return r?.ok ? ((await r.json()) as { links: { ref: string; title: string; kind: string }[] }).links : [];
    };
    const drawCover = () => {
      const sha = cover ? media.get(cover.replace(/^\.\//, '')) : undefined;
      $<HTMLElement>('[data-cover-preview]').replaceChildren(...(sha ? [Object.assign(document.createElement('img'), { src: `/api/admin/content/images/${sha}`, alt: '' })] : []));
      $<HTMLButtonElement>('[data-cover-choose]').disabled = !editable();
      $<HTMLButtonElement>('[data-cover-remove]').hidden = !cover || !editable();
      coverAlt.readOnly = !editable();
      definition.readOnly = !editable();
      aka.readOnly = !editable();
      coverAlt.required = Boolean(cover);
    };
    const drawRelated = () => {
      const list = $<HTMLElement>('[data-related-list]');
      list.replaceChildren(
        ...(related.length
          ? related.map((ref) => {
              const known = relatedTitles.get(ref);
              const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'button small', textContent: t('admin.content.remove') });
              remove.setAttribute('aria-label', t('admin.article.relatedRemove', { title: known?.title ?? ref }));
              remove.hidden = !editable();
              remove.addEventListener('click', () => {
                related = related.filter((r) => r !== ref);
                drawRelated();
                changed();
              });
              return li(span('', known?.title ?? ref), span('kind', known ? t(`admin.content.one.${known.kind}`) : ''), remove);
            })
          : [li(span('hint', t('admin.article.relatedNone')))]),
      );
      $<HTMLInputElement>('[data-related-search]').disabled = !editable();
    };
    redrawArticle = () => {
      drawCover();
      drawRelated();
    };
    // Titles for what's already related, from the same search the Link dialog uses.
    void Promise.all(related.map(async (ref) => (await findLinks(ref.split(/[:/]/).pop() ?? '')).find((l) => l.ref === ref))).then((found) => {
      for (const l of found) if (l) relatedTitles.set(l.ref, { title: l.title, kind: l.kind });
      drawRelated();
    });
    const search = $<HTMLInputElement>('[data-related-search]');
    const results = $<HTMLElement>('[data-related-results]');
    let searchTimer: ReturnType<typeof setTimeout> | undefined;
    search.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => {
        const q = search.value.trim();
        if (!q) return results.replaceChildren();
        const self = `${item.kind}:${item.slug}`;
        const links = (await findLinks(q)).filter((l) => l.ref !== self && !related.includes(l.ref)).slice(0, 8);
        results.replaceChildren(
          ...links.map((l) => {
            const add = Object.assign(document.createElement('button'), { type: 'button', className: 'button small', textContent: t('admin.content.add') });
            add.setAttribute('aria-label', `${t('admin.content.add')}: ${l.title}`);
            add.addEventListener('click', () => {
              if (related.length >= 8) {
                status.textContent = t('admin.article.relatedFull');
                return;
              }
              related = [...related, l.ref];
              relatedTitles.set(l.ref, { title: l.title, kind: l.kind });
              search.value = '';
              results.replaceChildren();
              drawRelated();
              changed();
              search.focus();
            });
            return li(span('', l.title), span('kind', t(`admin.content.one.${l.kind}`)), add);
          }),
        );
      }, 200);
    });
    $<HTMLButtonElement>('[data-cover-choose]').addEventListener('click', async () => {
      const image = await library.pick();
      if (!image) return;
      const res = await postJson(`/items/${item.id}/media`, { sha256: image.sha256 }).catch(() => null);
      if (!res?.ok) {
        status.textContent = t('admin.media.error.failed');
        return;
      }
      const placed = (await res.json()) as { file: string; sha256: string; alt: string };
      media.set(placed.file, placed.sha256);
      cover = `./${placed.file}`;
      if (!coverAlt.value.trim() && placed.alt) coverAlt.value = placed.alt;
      drawCover();
      changed();
    });
    $<HTMLButtonElement>('[data-cover-remove]').addEventListener('click', () => {
      cover = null;
      coverAlt.value = '';
      drawCover();
      changed();
    });
    coverAlt.addEventListener('input', () => changed());
    redrawArticle();
  }

  // ---- saving ----
  let dirty = false;
  let checkpointDirty = false;
  let checkpoint: ReturnType<typeof mountCheckpoint> | null = null;
  let saving: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let markdownMode = false;
  let editor: HwdojoEditor;
  const markdownBox = $<HTMLTextAreaElement>('[data-markdown]');
  const body = () => (markdownMode ? markdownBox.value : editor.markdown());
  const fields = () => {
    const out: Record<string, unknown> = { summary: field('summary').value };
    const title = field('title').value.trim();
    if (title) out.title = title;
    const minutes = Number(field('minutes').value);
    if ((item.kind === 'lesson' || item.kind === 'lab') && Number.isInteger(minutes) && minutes > 0) out.minutes = minutes;
    if (item.kind === 'article') Object.assign(out, { cover, coverAlt: coverAlt.value.trim() || null, related });
    if (item.kind === 'path') {
      const icon = iconInputs.find((i) => i.checked)?.value;
      if (icon) out.icon = icon;
    }
    if (item.kind === 'lab') Object.assign(out, { learn: learn.value.split('\n').map((l) => l.trim()).filter(Boolean), steps: labSteps() });
    if (item.kind === 'term') {
      delete out.summary;
      Object.assign(out, { definition: definition.value.trim(), aka: aka.value.split(',').map((a) => a.trim()).filter(Boolean).slice(0, 8), related });
    }
    const overrides = search?.value();
    if (overrides) Object.assign(out, { searchTitle: overrides.title, searchDescription: overrides.description, hideFromSearch: hide.checked });
    return out;
  };
  const saveNow = async (): Promise<void> => {
    clearTimeout(timer);
    if (saving) await saving;
    if (!dirty || !editable()) return;
    dirty = false;
    const sendCheckpoint = checkpointDirty && checkpoint;
    checkpointDirty = false;
    status.textContent = t('admin.editor.saving');
    saving = (async () => {
      const res = await postJson(`/items/${item.id}/save`, { body: body(), fields: fields(), ...(sendCheckpoint ? { checkpoint: checkpoint!.value() } : {}) }).catch(() => null);
      saving = null;
      if (res?.ok) {
        status.textContent = item.state === 'draft' ? t('admin.editor.savedDraft') : t('admin.editor.saved');
        if (item.state !== 'draft' && !item.hasChanges) {
          item = { ...item, hasChanges: true };
          drawHead();
        }
        return;
      }
      const failure = res ? ((await res.json().catch(() => ({}))) as { code?: string; lock?: LockState }) : {};
      const code = failure.code;
      dirty = true;
      checkpointDirty ||= Boolean(sendCheckpoint);
      if (code === 'PUBLISHING' || code === 'RETIRED') {
        await reload();
        return;
      }
      if (code === 'LOCKED') {
        // Someone took over: their editing starts from our last save, which is kept.
        dirty = false;
        checkpointDirty = false;
        lock = failure.lock ?? lock;
        await reload(true);
        status.textContent = lock.held ? '' : t('admin.lock.lost', { name: lock.holder.name });
        return;
      }
      status.textContent = t('admin.editor.notSaved', { why: code ? (s[`admin.content.error.${code}`] ?? code) : t('admin.editor.offline') });
      timer = setTimeout(() => void saveNow(), 5000);
    })();
    await saving;
  };
  const changed = () => {
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(() => void saveNow(), 800);
    const missing = markdownMode ? 0 : editor.missingAlt();
    altWarning.hidden = missing === 0;
    altWarning.textContent = t('admin.editor.altMissing', { n: String(missing) });
  };
  for (const f of fieldEls)
    f.addEventListener('input', () => {
      if (f.dataset.field === 'summary') count();
      if (f.dataset.field === 'title') drawHead();
      if (f.dataset.field === 'title' || f.dataset.field === 'summary') {
        search?.refresh();
        drawShare();
      }
      changed();
    });
  hide.addEventListener('change', changed);
  for (const i of iconInputs) i.addEventListener('change', changed);
  markdownBox.addEventListener('input', changed);
  window.addEventListener('beforeunload', (e) => {
    if (dirty || saving) e.preventDefault();
  });

  const library = mediaLibrary({ t, canEdit: item.canEdit, announce: (m) => (announcer.textContent = m) });

  // ---- the editor ----
  const toast = $<HTMLElement>('[data-toast]');
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const mount = async (markdown: string) =>
    mountEditor({
      root: $<HTMLElement>('[data-editor]'),
      markdown,
      readOnly: !editable(),
      t: (k, v) => t(`admin.${k}`, v),
      imageUrl: (src) => {
        const sha = media.get(src.replace(/^\.\//, ''));
        return sha ? `/api/admin/content/images/${sha}` : null;
      },
      images: () => [...media.keys()].sort(),
      upload: async (file) => {
        const res = await api(`/items/${item.id}/images?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file }).catch(() => null);
        if (!res?.ok) {
          const code = res ? ((await res.json().catch(() => ({}))) as { code?: string }).code : undefined;
          status.textContent = code === 'TOO_LARGE' ? t('admin.editor.uploadLarge') : code === 'BAD_IMAGE' ? t('admin.editor.uploadBad') : t('admin.editor.notSaved', { why: t('admin.editor.offline') });
          return null;
        }
        const { file: name } = (await res.json()) as { file: string };
        const fresh = await api(`/items/${item.id}`);
        if (fresh.ok) media = new Map(((await fresh.json()) as Item).media.map((m) => [m.file, m.sha256]));
        status.textContent = t('admin.editor.uploaded', { file: name });
        return name;
      },
      // The media library (#153): pick an image, put it next to this item, suggest its default alt text.
      library: async () => {
        const image = await library.pick();
        if (!image) return null;
        const res = await postJson(`/items/${item.id}/media`, { sha256: image.sha256 }).catch(() => null);
        if (!res?.ok) {
          status.textContent = t('admin.media.error.failed');
          return null;
        }
        const placed = (await res.json()) as { file: string; sha256: string; alt: string };
        media.set(placed.file, placed.sha256);
        status.textContent = t('admin.editor.uploaded', { file: placed.file });
        return { file: placed.file, alt: placed.alt };
      },
      searchLinks: async (q) => {
        const r = await api(`/links?q=${encodeURIComponent(q)}`).catch(() => null);
        return r?.ok ? ((await r.json()) as { links: { ref: string; title: string; kind: string; path: string | null }[] }).links : [];
      },
      onChange: changed,
      announce: (m) => (announcer.textContent = m),
      toast: (message, action) => showToast(message, action),
    });
  function showToast(message: string, action?: { label: string; run(): void }) {
        clearTimeout(toastTimer);
        $('[data-toast-text]').textContent = message;
        const button = $<HTMLButtonElement>('[data-toast-action]');
        button.hidden = !action;
        button.textContent = action?.label ?? '';
        button.onclick = () => {
          toast.hidden = true;
          action?.run();
        };
        toast.hidden = false;
        toastTimer = setTimeout(() => (toast.hidden = true), 8000);
  }
  editor = await mount(item.body);
  mountQuestions();
  const initialMissing = editor.missingAlt();
  altWarning.hidden = initialMissing === 0;
  altWarning.textContent = t('admin.editor.altMissing', { n: String(initialMissing) });

  // ---- the Checkpoint, below the text (Lessons) ----
  function mountQuestions() {
    const section = $<HTMLElement>('[data-checkpoint-section]');
    section.hidden = item.kind !== 'lesson' || item.checkpointText !== undefined;
    if (section.hidden) return;
    checkpoint = mountCheckpoint({
      root: $<HTMLElement>('[data-checkpoint]'),
      initial: item.checkpoint,
      readOnly: !editable(),
      t: (k, v) => t(`admin.${k}`, v),
      onChange: () => {
        checkpointDirty = true;
        changed();
      },
      announce: (m) => (announcer.textContent = m),
      toast: (message, action) => showToast(message, action),
    });
  }

  /**
   * Re-reads the item. `fresh` takes the server's words too (after the lock changes hands, the
   * other writer's last save is what's current); otherwise only the state follows.
   */
  const reload = async (fresh = false) => {
    const r = await api(`/items/${item.id}`);
    if (!r.ok) return;
    const wasEditable = editable();
    const next = (await r.json()) as Item;
    item = { ...next, lock: item.lock };
    thread = (await loadThread()) ?? thread;
    media = new Map(item.media.map((m) => [m.file, m.sha256]));
    if (fresh) {
      field('title').value = item.fields.title ?? '';
      field('summary').value = item.fields.summary ?? '';
      if (item.kind === 'lesson') field('minutes').value = String(item.fields.minutes ?? '');
      count();
      mountSearch();
    }
    drawHead();
    drawLock();
    if (fresh || wasEditable !== editable()) {
      // Re-mount so the editor's own read-only state follows (Publishing, Retired, the lock).
      const md = fresh ? item.body : body();
      await editor.destroy();
      editor = await mount(md);
      mountQuestions();
      if (fresh && markdownMode) markdownBox.value = item.body;
    }
    if (!editable() && !fresh) status.textContent = '';
  };

  // Check in while open; while someone else holds it, watch for it to free up or go quiet.
  setInterval(async () => {
    if (!item.canEdit || item.state === 'retired' || item.publishing) return;
    const was = lock.held;
    const now = await postLock('lock');
    if (!now) return;
    lock = now;
    if (was && !now.held) {
      const name = now.holder.name;
      dirty = false;
      await reload(true);
      status.textContent = t('admin.lock.lost', { name });
    } else if (!was && lock.held) {
      await reload(true);
      status.textContent = t('admin.lock.free');
    } else drawLock();
  }, 30_000);
  // The Take over button opens on time, between check-ins.
  setInterval(() => !lock.held && drawLock(), 5_000);
  takeOver.addEventListener('click', async () => {
    const result = await postLock('lock/take-over');
    if (!result) return;
    lock = result;
    if (!lock.held) return drawLock();
    await reload(true);
    status.textContent = t('admin.lock.tookOver');
    editor.focus();
  });
  // Leaving lets go at once, so the next writer needn't wait.
  window.addEventListener('pagehide', () => {
    if (lock.held && item.canEdit) navigator.sendBeacon(`/api/admin/content/items/${item.id}/lock/release`);
  });
  // While a Release is publishing it, check back until it's live and editing opens again.
  setInterval(() => {
    if (item.publishing && !document.hidden) void reload();
  }, 15000);

  // ---- View as Markdown ----
  const toggle = $<HTMLButtonElement>('[data-markdown-toggle]');
  toggle.addEventListener('click', async () => {
    if (!markdownMode) {
      markdownBox.value = editor.markdown();
      markdownBox.readOnly = !editable();
      markdownMode = true;
    } else {
      try {
        editor.setMarkdown(markdownBox.value);
      } catch (e) {
        status.textContent = t('admin.editor.markdownBad', { why: String((e as Error).message ?? e) });
        return;
      }
      markdownMode = false;
      changed();
    }
    toggle.setAttribute('aria-pressed', String(markdownMode));
    $<HTMLElement>('[data-editor]').hidden = markdownMode;
    $<HTMLElement>('[data-markdown-box]').hidden = !markdownMode;
    (markdownMode ? markdownBox : editor).focus();
  });

  // ---- Preview (saves first, so it shows what was just typed) ----
  const previewLink = $<HTMLAnchorElement>('[data-preview]');
  previewLink.href = `/admin/content/preview?id=${item.id}`;
  $<HTMLAnchorElement>('[data-history]').href = `/admin/content/history?id=${item.id}`;
  if (new URLSearchParams(location.search).has('restored')) status.textContent = t('admin.history.restored');
  previewLink.addEventListener('click', async (e) => {
    if (!dirty && !saving) return;
    e.preventDefault();
    await saveNow();
    location.href = previewLink.href;
  });

  // ---- Change address… (#158): a live item's old address redirects to the new one ----
  const addressDialog = $<HTMLDialogElement>('[data-address-dialog]');
  const newSlug = $<HTMLInputElement>('[data-new-slug]');
  const addressError = $<HTMLElement>('[data-address-error]');
  $<HTMLButtonElement>('[data-change-address]').addEventListener('click', () => {
    newSlug.value = item.slug;
    addressError.textContent = '';
    $('[data-address-prefix]').textContent = item.url.slice(0, item.url.length - item.slug.length);
    const warning = $<HTMLElement>('[data-address-warning]');
    warning.hidden = !item.everPublished;
    warning.textContent = t(item.kind === 'path' ? 'admin.address.warningPath' : item.kind === 'article' ? 'admin.address.warningArticle' : item.kind === 'term' ? 'admin.address.warningTerm' : 'admin.address.warning', { url: item.url });
    addressDialog.returnValue = '';
    addressDialog.showModal();
    newSlug.select();
  });
  newSlug.addEventListener('input', () => (addressError.textContent = ''));
  $<HTMLButtonElement>('[data-address-go]').addEventListener('click', async (e) => {
    e.preventDefault();
    const slug = newSlug.value.trim().toLowerCase();
    const res = await postJson(`/items/${item.id}/slug`, { slug }).catch(() => null);
    if (!res?.ok) {
      const code = res ? (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '') : '';
      addressError.textContent = s[`admin.address.error.${code}`] ?? t('admin.error.generic');
      newSlug.focus();
      return;
    }
    const done = (await res.json()) as { url: string; redirects: number };
    addressDialog.close();
    await reload();
    status.textContent = t(done.redirects ? 'admin.address.changedRedirect' : 'admin.address.changed', { url: done.url });
  });

  // ---- Publish… ----
  const publish = publishDialog({
    known: () => undefined,
    done: async (message) => {
      await reload();
      status.textContent = message;
    },
  });
  $<HTMLButtonElement>('[data-publish]').addEventListener('click', async () => {
    dirty ||= markdownMode;
    await saveNow();
    await publish({ id: item.id, title: field('title').value || item.fields.title || '', scheduledAt: item.scheduledAt });
  });
  $<HTMLButtonElement>('[data-cancel-schedule]').addEventListener('click', async () => {
    const res = await fetch(`/api/admin/content/items/${item.id}/schedule/cancel`, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' });
    const code = res.ok ? '' : (((await res.json().catch(() => ({}))) as { code?: string }).code ?? '');
    await reload();
    status.textContent = res.ok ? t('admin.content.scheduleCancelled', { title: field('title').value || item.fields.title || '' }) : (s[`admin.content.error.${code}`] ?? t('admin.error.generic'));
  });
}
