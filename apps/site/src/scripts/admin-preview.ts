import { adminGate } from './admin-gate.ts';
import { fill, messages } from './session.ts';

/**
 * /admin/content/preview?id=… (spec #139, ticket #146): the item's Exact preview, rendered by the
 * server with the site's own page components, in four views. The search-result and shared-link
 * views read the rendered page's own <title> and meta tags, so they show what search engines and
 * social sites will read.
 */
const s = messages<string>('admin-messages');
const t = (k: string, v: Record<string, string> = {}) => fill(s[k] ?? k, v);
const $ = <T extends Element>(sel: string) => document.querySelector<T>(sel)!;
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 160;

const id = Number(new URLSearchParams(location.search).get('id'));
const viewer = await adminGate(s, location.pathname + location.search, 'content');
if (viewer && Number.isSafeInteger(id) && id > 0) {
  $<HTMLElement>('[data-preview-page]').hidden = false;
  $<HTMLAnchorElement>('[data-edit]').href = `/admin/content/edit?id=${id}`;
  const base = `/api/admin/content/items/${id}/preview`;
  const status = $<HTMLElement>('[data-status]');

  // ---- tabs ----
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const choose = (tab: HTMLButtonElement, focus = false) => {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute('aria-selected', String(on));
      other.tabIndex = on ? 0 : -1;
      $<HTMLElement>(`[data-view="${other.dataset.tab}"]`).hidden = !on;
    }
    if (focus) tab.focus();
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => choose(tab));
    tab.addEventListener('keydown', (e) => {
      const at = tabs.indexOf(tab);
      const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      choose(tabs[(next + tabs.length) % tabs.length]!, true);
    });
  }

  /** Text up to a limit, then the part Google would cut, struck through. */
  const clipped = (into: HTMLElement, text: string, max: number) => {
    into.replaceChildren(text.slice(0, max));
    if (text.length > max) {
      const cut = Object.assign(document.createElement('span'), { className: 'cut', textContent: text.slice(max), title: t('admin.preview.cut') });
      into.append(cut);
    }
  };

  const load = async () => {
    status.hidden = false;
    status.textContent = t('admin.preview.building');
    const v = Date.now();
    const res = await fetch(`${base}?v=${v}`, { credentials: 'same-origin' }).catch(() => null);
    if (!res?.ok) {
      status.textContent = t('admin.preview.failed');
      return;
    }
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const problems = doc.querySelector('[data-preview-problems]');
    const box = $<HTMLElement>('[data-problems]');
    box.hidden = !problems;
    for (const view of document.querySelectorAll<HTMLElement>('[role="tabpanel"]')) view.classList.toggle('blocked', Boolean(problems));
    if (problems) {
      box.querySelector('ul')!.replaceChildren(...[...problems.querySelectorAll('li')].map((li) => Object.assign(document.createElement('li'), { textContent: li.textContent })));
      status.hidden = true;
      return;
    }
    const meta = (sel: string) => doc.querySelector<HTMLMetaElement>(sel)?.content ?? '';
    const title = doc.title;
    // A headline may be split over spans to colour its ending; the status badge in it isn't part of the title.
    const h1 = doc.querySelector('h1');
    for (const badge of h1?.querySelectorAll('.status') ?? []) badge.remove();
    const heading = h1?.textContent?.replace(/\s+/g, ' ').trim() || title;
    $('[data-heading]').textContent = `${t('admin.preview.page')}: ${heading}`;
    for (const frame of document.querySelectorAll<HTMLIFrameElement>('[data-frame]')) frame.src = `${base}?v=${v}`;
    const canonical = doc.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? '';
    const path = canonical ? new URL(canonical).pathname : '';
    $('[data-serp-url]').textContent = `https://hwdojo.com${path ? ` › ${path.split('/').filter(Boolean).join(' › ')}` : ''}`;
    clipped($('[data-serp-title]'), title, TITLE_MAX);
    clipped($('[data-serp-desc]'), meta('meta[name="description"]'), DESCRIPTION_MAX);
    $<HTMLImageElement>('[data-share-image]').src = `${base}/og.png?v=${v}`;
    $('[data-share-title]').textContent = meta('meta[property="og:title"]') || title;
    $('[data-share-desc]').textContent = meta('meta[property="og:description"]') || meta('meta[name="description"]');
    status.hidden = true;
  };
  $('[data-refresh]').addEventListener('click', () => void load());
  await load();
}
