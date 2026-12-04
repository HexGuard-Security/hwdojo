/**
 * The Google result, edited in place (spec #139, ticket #157): used by the editor's Search &
 * sharing panel and the Search & links section's site pages. The title and description are typed
 * straight into the result; left empty, the page's defaults show faded in their place. Live counts
 * say when Google would cut the text off, and Use defaults clears both overrides.
 */
import { SEARCH_LIMITS } from '@hwdojo/content/model';

export interface SearchResultOptions {
  root: HTMLElement;
  /** Unique within the page, for the fields' ids. */
  id: string;
  /** The page's address, shown as Google shows it. */
  url: string;
  title: string | null;
  description: string | null;
  /** The defaults, read each time (a Lesson's follows its title as it's typed). */
  defaults(): { title: string; description: string };
  t(key: string, vars?: Record<string, string>): string;
  onInput(): void;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria-') || k.startsWith('data-') || k === 'for') node.setAttribute(k, String(v));
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  node.append(...children);
  return node;
};

export function searchResultEditor(o: SearchResultOptions) {
  const { t } = o;
  const titleId = `${o.id}-title`;
  const descId = `${o.id}-desc`;
  const title = el('textarea', { id: titleId, className: 'serp-title', rows: 1, maxLength: 200, value: o.title ?? '', 'aria-describedby': `${titleId}-count`, spellcheck: true });
  const desc = el('textarea', { id: descId, className: 'serp-desc', rows: 3, maxLength: 500, value: o.description ?? '', 'aria-describedby': `${descId}-count`, spellcheck: true });
  const titleCount = el('p', { id: `${titleId}-count`, className: 'serp-count' });
  const descCount = el('p', { id: `${descId}-count`, className: 'serp-count' });
  const reset = el('button', { type: 'button', className: 'button small', textContent: t('admin.search.useDefaults') });
  const path = o.url === '/' ? '' : ` › ${o.url.split('/').filter(Boolean).join(' › ')}`;

  /** A title can't hold a line break; Enter would add one. */
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') e.preventDefault();
  });
  const fit = (box: HTMLTextAreaElement) => {
    box.style.blockSize = 'auto';
    box.style.blockSize = `${box.scrollHeight}px`;
  };
  const count = (box: HTMLTextAreaElement, out: HTMLElement, fallback: string, limit: number, kind: 'title' | 'description') => {
    const n = (box.value.trim() || fallback).length;
    const over = n > limit;
    const thin = kind === 'description' && n > 0 && n < SEARCH_LIMITS.thinDescription;
    out.classList.toggle('warn', over || thin);
    out.textContent = t(over ? `admin.search.${kind}Over` : thin ? 'admin.search.descriptionThin' : `admin.search.${kind}Count`, { n: String(n), max: String(limit), min: String(SEARCH_LIMITS.thinDescription) });
  };
  const refresh = () => {
    const d = o.defaults();
    title.placeholder = d.title;
    desc.placeholder = d.description;
    count(title, titleCount, d.title, SEARCH_LIMITS.title, 'title');
    count(desc, descCount, d.description, SEARCH_LIMITS.description, 'description');
    reset.disabled = title.readOnly || (!title.value.trim() && !desc.value.trim());
    fit(title);
    fit(desc);
  };
  for (const box of [title, desc])
    box.addEventListener('input', () => {
      if (box === title) title.value = title.value.replace(/[\r\n]+/g, ' ');
      refresh();
      o.onInput();
    });
  reset.addEventListener('click', () => {
    title.value = '';
    desc.value = '';
    refresh();
    o.onInput();
    title.focus();
  });

  o.root.replaceChildren(
    el(
      'div',
      { className: 'serp-edit' },
      el('p', { className: 'serp-site' }, el('span', { className: 'serp-icon', 'aria-hidden': 'true' }), el('span', {}, el('span', { className: 'serp-name', textContent: 'hwdojo' }), el('span', { className: 'serp-url', textContent: `https://hwdojo.com${path}` }))),
      el('label', { className: 'serp-label', for: titleId, textContent: t('admin.search.title') }),
      title,
      el('label', { className: 'serp-label', for: descId, textContent: t('admin.search.description') }),
      desc,
    ),
    titleCount,
    descCount,
    reset,
  );
  // Sized once it's in the page.
  requestAnimationFrame(refresh);
  refresh();

  return {
    /** The overrides: null where the default is used. */
    value: () => ({ title: title.value.trim() || null, description: desc.value.trim() || null }),
    refresh,
    setReadOnly(readOnly: boolean) {
      title.readOnly = readOnly;
      desc.readOnly = readOnly;
      refresh();
    },
  };
}
