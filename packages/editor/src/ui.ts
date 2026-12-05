import { type Editor, editorViewCtx, editorViewOptionsCtx } from '@milkdown/kit/core';
import { undoCommand } from '@milkdown/kit/plugin/history';
import { listener, listenerCtx } from '@milkdown/kit/plugin/listener';
import { createTable } from '@milkdown/kit/preset/gfm';
import { toggleMark } from '@milkdown/kit/prose/commands';
import { keymap } from '@milkdown/kit/prose/keymap';
import { closeHistory } from '@milkdown/kit/prose/history';
import type { Node as PmNode } from '@milkdown/kit/prose/model';
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView, NodeView } from '@milkdown/kit/prose/view';
import { $prose, $view, callCommand, replaceAll } from '@milkdown/kit/utils';
import { CALLOUTS, calloutSchema, figureSchema, hwdojoEditor, rawBlockSchema, toMarkdown } from './markdown.ts';

/**
 * The block editor's interface (ticket #145; prototype B in #121): ⋮⋮ (block menu or drag) and +
 * beside the current block, a Bold / Italic / Link toolbar over a selection, link search that
 * stores `lesson:` / `path:` / `lab:` / `article:` references, figures with required alt text,
 * callouts, and read-only raw blocks. The block menu is the keyboard path for everything dragging
 * does (#137): Shift+F10 opens it; Alt+↑ and Alt+↓ move the current block.
 */

export interface LinkChoice {
  ref: string;
  title: string;
  kind: string;
  path: string | null;
}

export interface EditorOptions {
  root: HTMLElement;
  markdown: string;
  readOnly: boolean;
  t(key: string, vars?: Record<string, string>): string;
  /** `./board.png` → an address the browser can show, or null. */
  imageUrl(src: string): string | null;
  /** The images next to this item, for a figure's picker. */
  images(): string[];
  /** Uploads an image next to this item; returns its file name, or null (having said why). */
  upload(file: File): Promise<string | null>;
  /** Opens the media library (#153); returns the chosen image's file name next to this item and its default alt text. */
  library?(): Promise<{ file: string; alt: string } | null>;
  searchLinks(query: string): Promise<LinkChoice[]>;
  /** Called after every change to the document. */
  onChange(): void;
  /** Speaks a short status through the page's live region. */
  announce(message: string): void;
  /** A message with an optional Undo action. */
  toast(message: string, action?: { label: string; run(): void }): void;
  /**
   * The blocks + can add, in order (default: all). Campaigns (#171) use the email-safe set:
   * paragraph, heading, lists and `button`, a paragraph that is only a bold link.
   */
  blocks?: string[];
}

export interface HwdojoEditor {
  markdown(): string;
  setMarkdown(markdown: string): void;
  /** Figures whose alt text is empty. */
  missingAlt(): number;
  focus(): void;
  destroy(): Promise<void>;
}

type Attrs = Record<string, string>;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria-') || k.startsWith('data-') || k === 'role' || k === 'for') node.setAttribute(k, String(v));
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...children);
  return node;
};

/** The top-level blocks with their offsets. */
function blocks(doc: PmNode) {
  const out: { node: PmNode; pos: number }[] = [];
  doc.forEach((node, pos) => out.push({ node, pos }));
  return out;
}
/** Index of the top-level block holding a position. (Block operations below each start their own Undo step, via closeHistory.) */
function blockIndexAt(doc: PmNode, pos: number) {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  return $pos.depth === 0 ? Math.min($pos.index(0), doc.childCount - 1) : $pos.index(0);
}

export async function mountEditor(opts: EditorOptions): Promise<HwdojoEditor> {
  const { t } = opts;
  const frame = el('div', { className: 'hw-editor' });
  const surface = el('div', { className: 'hw-surface prose reading' });
  frame.append(surface);
  opts.root.append(frame);
  // Assigned once the editor exists; the node views and handlers below run only after that.
  // eslint-disable-next-line prefer-const
  let view!: EditorView;

  // ---- node views ----
  const figureView = $view(figureSchema.node, () => (node, v, getPos): NodeView => {
    let current = node;
    const dom = el('figure', { className: 'hw-figure' });
    const picture = el('div', { className: 'hw-figure-image', contentEditable: 'false' });
    const caption = el('figcaption', { 'data-placeholder': t('editor.figure.caption') });
    const controls = el('div', { className: 'hw-figure-controls', contentEditable: 'false' });
    const id = `alt-${Math.random().toString(36).slice(2)}`;
    const altLabel = el('label', { for: id, textContent: t('editor.figure.alt') });
    const alt = el('input', { id, type: 'text', maxLength: 300, readOnly: opts.readOnly });
    const altProblem = el('p', { className: 'hw-problem', id: `${id}-p`, textContent: t('editor.figure.altMissing') });
    const pick = el('select', { 'aria-label': t('editor.figure.image'), disabled: opts.readOnly });
    controls.append(el('div', { className: 'hw-field' }, altLabel, alt, altProblem), el('div', { className: 'hw-field' }, el('label', { textContent: t('editor.figure.image') }), pick));
    pick.previousElementSibling!.setAttribute('for', (pick.id = `${id}-src`));
    dom.append(picture, caption, controls);

    const attrs = () => current.attrs.attributes as Attrs;
    const setAttr = (key: string, value: string) => {
      const pos = getPos();
      if (pos === undefined) return;
      const next = { ...attrs() };
      // Existing keys keep their place; new ones go last; an emptied one is dropped (the build reports it missing).
      if (value) next[key] = value;
      else delete next[key];
      v.dispatch(v.state.tr.setNodeMarkup(pos, undefined, { attributes: next }));
    };
    /** A chosen image, with its default alt text suggested when this figure has none yet. */
    const choose = (file: string, suggestedAlt = '') => {
      const pos = getPos();
      if (pos === undefined) return;
      const next: Attrs = { ...attrs(), src: `./${file}` };
      if (!(next.alt ?? '').trim() && suggestedAlt.trim()) next.alt = suggestedAlt.trim();
      v.dispatch(v.state.tr.setNodeMarkup(pos, undefined, { attributes: next }));
    };
    const draw = () => {
      const a = attrs();
      const url = a.src ? opts.imageUrl(a.src) : null;
      picture.replaceChildren(url ? el('img', { src: url, alt: '' }) : el('p', { className: 'hw-muted', textContent: t('editor.figure.choose') }));
      if (document.activeElement !== alt) alt.value = a.alt ?? '';
      const missing = !(a.alt ?? '').trim();
      alt.setAttribute('aria-invalid', String(missing));
      if (missing) alt.setAttribute('aria-describedby', altProblem.id);
      else alt.removeAttribute('aria-describedby');
      altProblem.hidden = !missing;
      dom.classList.toggle('hw-invalid', missing);
      const files = opts.images();
      const chosen = (a.src ?? '').replace(/^\.\//, '');
      pick.replaceChildren(
        el('option', { value: '', textContent: t('editor.figure.none'), selected: !chosen }),
        ...files.map((f) => el('option', { value: f, textContent: f, selected: f === chosen })),
        ...(chosen && !files.includes(chosen) ? [el('option', { value: chosen, textContent: chosen, selected: true })] : []),
        ...(opts.readOnly ? [] : [el('option', { value: '__upload', textContent: t('editor.figure.upload') })]),
        ...(opts.readOnly || !opts.library ? [] : [el('option', { value: '__library', textContent: t('editor.figure.library') })]),
      );
    };
    alt.addEventListener('input', () => setAttr('alt', alt.value));
    pick.addEventListener('change', async () => {
      if (pick.value === '__library') {
        const chosen = await opts.library!();
        if (chosen) choose(chosen.file, chosen.alt);
        else draw();
        return;
      }
      if (pick.value !== '__upload') return setAttr('src', pick.value ? `./${pick.value}` : '');
      const input = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/avif,image/gif,image/svg+xml' });
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        const name = file ? await opts.upload(file) : null;
        if (name) choose(name);
        else draw();
      });
      input.click();
    });
    draw();
    return {
      dom,
      contentDOM: caption,
      update(next) {
        if (next.type !== current.type) return false;
        current = next;
        draw();
        return true;
      },
      stopEvent: (e) => controls.contains(e.target as Node),
      ignoreMutation: (m) => !caption.contains(m.target),
    };
  });

  const calloutView = $view(calloutSchema.node, () => (node, v, getPos): NodeView => {
    let current = node;
    const dom = el('aside', { className: `callout callout-${node.attrs.kind} hw-callout` });
    const kind = el('select', { 'aria-label': t('editor.callout.kind'), disabled: opts.readOnly, contentEditable: 'false' });
    for (const k of CALLOUTS) kind.append(el('option', { value: k, textContent: t(`editor.block.${k}`) }));
    const head = el('div', { className: 'hw-callout-head', contentEditable: 'false' }, kind);
    const body = el('div');
    dom.append(head, body);
    kind.value = node.attrs.kind;
    kind.addEventListener('change', () => {
      const pos = getPos();
      if (pos !== undefined) v.dispatch(v.state.tr.setNodeMarkup(pos, undefined, { kind: kind.value }));
    });
    return {
      dom,
      contentDOM: body,
      update(next) {
        if (next.type !== current.type) return false;
        current = next;
        dom.className = `callout callout-${next.attrs.kind} hw-callout`;
        kind.value = next.attrs.kind;
        return true;
      },
      stopEvent: (e) => head.contains(e.target as Node),
      ignoreMutation: (m) => !body.contains(m.target),
    };
  });

  const rawView = $view(rawBlockSchema.node, () => (node): NodeView => {
    const dom = el('div', { className: 'hw-raw', contentEditable: 'false' }, el('p', { className: 'hw-muted', textContent: t('editor.raw') }), el('pre', { textContent: node.attrs.value }));
    return { dom };
  });

  // ---- block operations (each is one transaction, so one Undo) ----
  const current = () => {
    const sel = view.state.selection;
    return blockIndexAt(view.state.doc, sel instanceof NodeSelection ? sel.from + 1 : sel.from);
  };
  const focusBlock = (index: number) => {
    const b = blocks(view.state.doc)[index];
    if (!b) return;
    const tr = view.state.tr;
    const inside = b.node.isTextblock || b.node.isAtom ? null : TextSelection.findFrom(view.state.doc.resolve(b.pos + 1), 1);
    tr.setSelection(b.node.isAtom ? NodeSelection.create(tr.doc, b.pos) : (inside ?? TextSelection.create(tr.doc, b.pos + 1)));
    view.dispatch(tr.scrollIntoView());
    view.focus();
  };
  const moveTo = (from: number, to: number) => {
    const list = blocks(view.state.doc);
    const b = list[from];
    if (!b || to < 0 || to > list.length || to === from || to === from + 1) return false;
    const tr = closeHistory(view.state.tr).delete(b.pos, b.pos + b.node.nodeSize);
    const target = to > from ? list[to - 1]!.pos + list[to - 1]!.node.nodeSize - b.node.nodeSize : list[to]!.pos;
    tr.insert(target, b.node);
    view.dispatch(tr);
    focusBlock(to > from ? to - 1 : to);
    return true;
  };
  const ops = {
    up: (i: number) => moveTo(i, i - 1) && opts.announce(t('editor.moved.up')),
    down: (i: number) => moveTo(i, i + 2) && opts.announce(t('editor.moved.down')),
    duplicate: (i: number) => {
      const b = blocks(view.state.doc)[i]!;
      view.dispatch(closeHistory(view.state.tr).insert(b.pos + b.node.nodeSize, b.node.copy(b.node.content)));
      focusBlock(i + 1);
      opts.announce(t('editor.duplicated'));
    },
    delete: (i: number) => {
      const doc = view.state.doc;
      const b = blocks(doc)[i]!;
      const tr = closeHistory(view.state.tr);
      if (doc.childCount === 1) tr.replaceWith(0, doc.content.size, view.state.schema.nodes.paragraph!.create());
      else tr.delete(b.pos, b.pos + b.node.nodeSize);
      view.dispatch(tr);
      focusBlock(Math.min(i, view.state.doc.childCount - 1));
      opts.toast(t('editor.deleted'), {
        label: t('editor.undo'),
        run: () => {
          editor.action(callCommand(undoCommand.key));
          view.focus();
        },
      });
    },
  };
  const insertBelow = (i: number, type: string) => {
    const s = view.state.schema;
    const p = () => s.nodes.paragraph!.create();
    const make: Record<string, () => PmNode> = {
      paragraph: p,
      heading: () => s.nodes.heading!.create({ level: 2 }),
      bullet_list: () => s.nodes.bullet_list!.create(null, s.nodes.list_item!.create(null, p())),
      ordered_list: () => s.nodes.ordered_list!.create(null, s.nodes.list_item!.create(null, p())),
      table: () => editor.action((ctx) => createTable(ctx, 2, 2)),
      figure: () => s.nodes.figure!.create({ attributes: {} }),
      button: () => s.nodes.paragraph!.create(null, s.text(t('editor.buttonText'), [s.marks.strong!.create(), s.marks.link!.create({ href: 'https://hwdojo.com/' })])),
      ...Object.fromEntries(CALLOUTS.map((k) => [k, () => s.nodes.callout!.create({ kind: k }, p())])),
    };
    const b = blocks(view.state.doc)[i];
    const at = b ? b.pos + b.node.nodeSize : view.state.doc.content.size;
    view.dispatch(closeHistory(view.state.tr).insert(at, make[type]!()));
    focusBlock(i + 1);
  };

  // ---- the gutter: + and ⋮⋮ beside the current block ----
  const gutter = el('div', { className: 'hw-gutter', hidden: opts.readOnly });
  const plus = el('button', { type: 'button', className: 'hw-handle', textContent: '+', 'aria-label': t('editor.add'), 'aria-haspopup': 'menu' });
  // A div, not a <button>: browsers won't start a native drag from a button.
  const grip = el('div', { className: 'hw-handle hw-grip', textContent: '⋮⋮', role: 'button', tabIndex: 0, 'aria-label': t('editor.blockMenu'), 'aria-haspopup': 'menu', draggable: true });
  grip.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      grip.click();
    }
  });
  gutter.append(plus, grip);
  frame.prepend(gutter);
  let gutterIndex = 0;
  const placeGutter = (index: number) => {
    if (!view) return;
    const b = blocks(view.state.doc)[index];
    const dom = b ? (view.nodeDOM(b.pos) as HTMLElement | null) : null;
    if (!dom || !(dom instanceof HTMLElement)) return;
    gutterIndex = index;
    gutter.style.top = `${dom.getBoundingClientRect().top - frame.getBoundingClientRect().top}px`;
  };
  surface.addEventListener('mousemove', (e) => {
    if (!view) return;
    const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
    if (hit) placeGutter(blockIndexAt(view.state.doc, hit.inside >= 0 ? hit.inside + 1 : hit.pos));
  });

  // ---- menus ----
  const menu = el('div', { className: 'hw-menu', role: 'menu', hidden: true });
  frame.append(menu);
  let menuReturn: HTMLElement | null = null;
  const closeMenu = (refocus = true) => {
    menu.hidden = true;
    if (refocus) (menuReturn === grip || menuReturn === plus ? view.dom : (menuReturn ?? view.dom)).focus();
  };
  const openMenu = (anchor: HTMLElement, label: string, items: { label: string; run(): void; disabled?: boolean }[]) => {
    menuReturn = anchor;
    menu.setAttribute('aria-label', label);
    menu.replaceChildren(
      ...items.map((item) => {
        const b = el('button', { type: 'button', role: 'menuitem', textContent: item.label, tabIndex: -1, disabled: Boolean(item.disabled) });
        b.addEventListener('click', () => {
          closeMenu(false);
          item.run();
        });
        return b;
      }),
    );
    menu.style.top = `${anchor.getBoundingClientRect().bottom - frame.getBoundingClientRect().top + 4}px`;
    menu.hidden = false;
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  };
  menu.addEventListener('keydown', (e) => {
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      items[(at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      items[e.key === 'Home' ? 0 : items.length - 1]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      closeMenu();
    }
  });
  document.addEventListener('mousedown', (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== grip && e.target !== plus) closeMenu(false);
  });
  const blockMenu = (anchor: HTMLElement, i: number) => {
    const count = view.state.doc.childCount;
    openMenu(anchor, t('editor.blockMenu'), [
      { label: t('editor.moveUp'), run: () => ops.up(i), disabled: i === 0 },
      { label: t('editor.moveDown'), run: () => ops.down(i), disabled: i >= count - 1 },
      { label: t('editor.duplicate'), run: () => ops.duplicate(i) },
      { label: t('editor.delete'), run: () => ops.delete(i) },
    ]);
  };
  const addMenu = (anchor: HTMLElement, i: number) =>
    openMenu(
      anchor,
      t('editor.add'),
      (opts.blocks ?? ['paragraph', 'heading', 'bullet_list', 'ordered_list', 'table', 'figure', ...CALLOUTS]).map((type) => ({ label: t(`editor.block.${type}`), run: () => insertBelow(i, type) })),
    );
  grip.addEventListener('click', () => blockMenu(grip, gutterIndex));
  plus.addEventListener('click', () => addMenu(plus, gutterIndex));

  // ---- dragging ⋮⋮ (the pointer route; the block menu does the same by keyboard) ----
  const DRAG = 'application/x-hwdojo-block';
  const indicator = el('div', { className: 'hw-drop', hidden: true, 'aria-hidden': 'true' });
  indicator.style.pointerEvents = 'none';
  frame.append(indicator);
  let dropAt = -1;
  grip.addEventListener('dragstart', (e) => {
    e.dataTransfer?.setData(DRAG, String(gutterIndex));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  });
  const dropTarget = (e: DragEvent) => {
    const list = blocks(view.state.doc);
    for (let i = 0; i < list.length; i++) {
      const dom = view.nodeDOM(list[i]!.pos) as HTMLElement | null;
      if (!(dom instanceof HTMLElement)) continue;
      const r = dom.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) return { index: i, y: r.top };
    }
    const last = view.nodeDOM(list[list.length - 1]!.pos) as HTMLElement;
    return { index: list.length, y: last.getBoundingClientRect().bottom };
  };
  frame.addEventListener(
    'dragover',
    (e) => {
      if (!e.dataTransfer?.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      const target = dropTarget(e);
      dropAt = target.index;
      indicator.hidden = false;
      indicator.style.top = `${target.y - frame.getBoundingClientRect().top - 2}px`;
    },
    true,
  );
  frame.addEventListener(
    'drop',
    (e) => {
      if (!e.dataTransfer?.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      indicator.hidden = true;
      const from = Number(e.dataTransfer.getData(DRAG));
      if (dropAt >= 0 && moveTo(from, dropAt)) opts.announce(t('editor.moved'));
    },
    true,
  );
  grip.addEventListener('dragend', () => (indicator.hidden = true));

  // ---- the selection toolbar: Bold, Italic, Link ----
  const bar = el('div', { className: 'hw-toolbar', role: 'toolbar', 'aria-label': t('editor.format'), hidden: true });
  const fmt = (label: string, key: string, run: () => void) => {
    const b = el('button', { type: 'button', textContent: label, 'aria-label': t(key), title: t(key) });
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', run);
    bar.append(b);
    return b;
  };
  const markOn = (name: string) => {
    const { from, to, empty, $from } = view.state.selection;
    const type = view.state.schema.marks[name]!;
    return empty ? Boolean(type.isInSet(view.state.storedMarks ?? $from.marks())) : view.state.doc.rangeHasMark(from, to, type);
  };
  const toggle = (name: string) => () => {
    toggleMark(view.state.schema.marks[name]!)(view.state, view.dispatch);
    view.focus();
  };
  const boldBtn = fmt('B', 'editor.bold', toggle('strong'));
  const italicBtn = fmt('I', 'editor.italic', toggle('emphasis'));
  fmt('🔗', 'editor.link', () => void openLink());
  frame.append(bar);
  const placeBar = () => {
    if (!view) return;
    const sel = view.state.selection;
    if (opts.readOnly || sel.empty || !(sel instanceof TextSelection) || !view.hasFocus()) {
      if (!bar.contains(document.activeElement)) bar.hidden = true;
      return;
    }
    const start = view.coordsAtPos(sel.from);
    const box = frame.getBoundingClientRect();
    bar.hidden = false;
    bar.style.top = `${start.top - box.top - bar.offsetHeight - 6}px`;
    bar.style.left = `${Math.max(0, start.left - box.left)}px`;
    boldBtn.setAttribute('aria-pressed', String(markOn('strong')));
    italicBtn.setAttribute('aria-pressed', String(markOn('emphasis')));
  };

  // ---- link search ----
  const dialog = el('dialog', { className: 'hw-link-dialog card', 'aria-labelledby': 'hw-link-h' });
  const search = el('input', { type: 'search', id: 'hw-link-q', autocomplete: 'off' });
  const results = el('ul', { className: 'hw-link-results', role: 'listbox', 'aria-label': t('editor.linkResults') });
  const removeLink = el('button', { type: 'button', className: 'button', textContent: t('editor.linkRemove') });
  const cancel = el('button', { type: 'button', className: 'button', textContent: t('editor.cancel') });
  dialog.append(
    el('h2', { id: 'hw-link-h', textContent: t('editor.linkTitle') }),
    el('label', { for: 'hw-link-q', textContent: t('editor.linkSearch') }),
    search,
    results,
    el('div', { className: 'hw-dialog-actions' }, removeLink, cancel),
  );
  document.body.append(dialog);
  let linkRange: { from: number; to: number } | null = null;
  const applyLink = (href: string | null, text?: string) => {
    if (!linkRange) return;
    const { from, to } = linkRange;
    const type = view.state.schema.marks.link!;
    const tr = view.state.tr;
    if (href === null) tr.removeMark(from, to, type);
    else if (from === to) {
      const label = text ?? href;
      tr.insertText(label, from).addMark(from, from + label.length, type.create({ href }));
    } else tr.removeMark(from, to, type).addMark(from, to, type.create({ href }));
    // What's typed next isn't part of the link.
    tr.removeStoredMark(type);
    view.dispatch(tr);
    dialog.close();
    view.focus();
  };
  let searchSeq = 0;
  const runSearch = async () => {
    const q = search.value.trim();
    const seq = ++searchSeq;
    const web = /^(https:\/\/|mailto:)\S+$/.test(q) ? [{ ref: q, title: q, kind: 'web', path: null }] : [];
    const found = /^(https?:|mailto:)/.test(q) ? [] : await opts.searchLinks(q);
    if (seq !== searchSeq) return;
    const choices = [...web, ...found];
    results.replaceChildren(
      ...(choices.length
        ? choices.map((c) => {
            const b = el('button', { type: 'button', role: 'option', className: 'hw-link-choice' }, el('strong', { textContent: c.title }), el('span', { className: 'hw-muted', textContent: ` ${t(`editor.kind.${c.kind}`)}${c.path ? ` · ${c.path}` : ''} · ${c.ref}` }));
            b.addEventListener('click', () => applyLink(c.ref, c.title));
            return el('li', {}, b);
          })
        : [el('li', { className: 'hw-muted', textContent: t('editor.linkNone') })]),
    );
  };
  search.addEventListener('input', () => void runSearch());
  search.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      results.querySelector<HTMLButtonElement>('button')?.focus();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      results.querySelector<HTMLButtonElement>('button')?.click();
    }
  });
  results.addEventListener('keydown', (e) => {
    const all = [...results.querySelectorAll<HTMLButtonElement>('button')];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = at + (e.key === 'ArrowDown' ? 1 : -1);
      (next < 0 ? search : all[Math.min(next, all.length - 1)])?.focus();
    }
  });
  removeLink.addEventListener('click', () => applyLink(null));
  cancel.addEventListener('click', () => {
    dialog.close();
    view.focus();
  });
  const openLink = async () => {
    const { from, to } = view.state.selection;
    linkRange = { from, to };
    const existing = view.state.doc.rangeHasMark(from, to === from ? from + 1 : to, view.state.schema.marks.link!);
    removeLink.hidden = !existing;
    search.value = '';
    dialog.showModal();
    search.focus();
    await runSearch();
  };

  // ---- keys ----
  const keys = $prose(() =>
    keymap({
      'Shift-F10': () => {
        const i = current();
        placeGutter(i);
        blockMenu(grip, i);
        return true;
      },
      'Alt-ArrowUp': () => Boolean(ops.up(current())),
      'Alt-ArrowDown': () => Boolean(ops.down(current())),
      'Mod-k': () => (void openLink(), true),
    }),
  );

  const editor: Editor = hwdojoEditor(surface, opts.markdown)
    .config((ctx) => {
      ctx.update(editorViewOptionsCtx, (o) => ({ ...o, editable: () => !opts.readOnly, attributes: { class: 'hw-doc', role: 'textbox', 'aria-multiline': 'true', 'aria-label': t('editor.label') } }));
      ctx.get(listenerCtx).updated((_ctx, doc, prev) => {
        if (prev && !doc.eq(prev)) opts.onChange();
      });
      ctx.get(listenerCtx).selectionUpdated(() => {
        placeBar();
        if (view) placeGutter(current());
      });
      ctx.get(listenerCtx).blur(() => setTimeout(placeBar, 0));
    })
    .use(listener)
    .use([keys, figureView, calloutView, rawView]);
  await editor.create();
  view = editor.action((ctx) => ctx.get(editorViewCtx));
  placeGutter(0);

  return {
    markdown: () => toMarkdown(editor),
    setMarkdown: (md) => editor.action(replaceAll(md)),
    missingAlt: () => {
      let n = 0;
      view.state.doc.descendants((node) => {
        if (node.type.name === 'figure' && !String((node.attrs.attributes as Attrs).alt ?? '').trim()) n++;
      });
      return n;
    },
    focus: () => view.focus(),
    destroy: async () => {
      dialog.remove();
      await editor.destroy();
      frame.remove();
    },
  };
}
