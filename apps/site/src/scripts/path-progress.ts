import type { PathPage } from '@hwdojo/content';
import { deriveProgress } from '@hwdojo/content/progress';
import { learningApi } from './learning-api.ts';
import { fill, lookupSession, messages, sessionState, termsStep } from './session.ts';

/**
 * Path Progress, honestly (spec #95): never "0 of N" while unknown, never a jump. The meter and the
 * per-Item states have reserved slots; a quiet placeholder appears only if loading takes over
 * 300 ms; a failure says so with Try Again, and the Item links keep working.
 */
type Key = 'progress.complete' | 'progress.inProgress' | 'progress.meter' | 'progress.continue' | 'progress.pathComplete' | 'progress.review';
export const PLACEHOLDER_DELAY_MS = 300;

const dataEl = document.getElementById('path-data');
const meter = document.querySelector<HTMLElement>('[data-path-meter]');
if (dataEl?.textContent && meter) {
  const path = JSON.parse(dataEl.textContent) as PathPage;
  const strings = messages<Key>('path-messages');
  const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);
  const items = path.modules.flatMap((m) => m.items);
  const stateEl = (kind: string, slug: string) => document.querySelector<HTMLElement>(`[data-item-state="${CSS.escape(`${kind}:${slug}`)}"]`);
  const setMeter = (state: 'idle' | 'loading' | 'ready' | 'visitor' | 'failed') => {
    meter.dataset.state = state;
    meter.setAttribute('aria-busy', String(state === 'loading' || state === 'idle'));
  };

  const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('[data-continue]'), (link) => ({
    link,
    href: link.getAttribute('href') ?? '',
    label: link.textContent,
  }));

  /** The page as built: no Item states, an empty meter and the original Start links. */
  const reset = () => {
    for (const item of items) {
      const el = stateEl(item.kind, item.slug);
      if (el) {
        el.dataset.state = '';
        el.textContent = '';
      }
    }
    meter.querySelector('progress')?.removeAttribute('value');
    const label = meter.querySelector('[data-meter-label]');
    if (label) label.textContent = '';
    for (const { link, href, label } of links) {
      link.setAttribute('href', href);
      link.textContent = label;
    }
    setMeter('idle');
  };

  // Only the newest load may change the page.
  let request = 0;
  const load = async (first = false) => {
    const id = ++request;
    reset();
    const placeholder = () =>
      setTimeout(() => {
        if (id !== request) return;
        setMeter('loading');
        for (const item of items) {
          const el = stateEl(item.kind, item.slug);
          if (el) el.dataset.state = 'loading';
        }
      }, PLACEHOLDER_DELAY_MS);
    // A first visit shows no placeholder until the Learner is known to be signed in.
    let pending = first ? undefined : placeholder();
    const session = await (first ? sessionState() : lookupSession());
    if (id !== request) return;
    if (session.kind !== 'signed-in') {
      clearTimeout(pending);
      reset();
      setMeter(session.kind === 'unknown' ? 'failed' : 'visitor');
      // sessionState() sends an Account without the Terms on by itself; a fresh lookup doesn't.
      const to = first ? null : termsStep(session, location.pathname + location.search);
      if (to) location.replace(to);
      return;
    }
    pending ??= placeholder();
    const result = await learningApi.progress(path.slug).catch(() => null);
    if (id !== request) return;
    clearTimeout(pending);
    reset();
    if (!result) {
      setMeter('failed');
      return;
    }

    const progress = deriveProgress(path, result.items);
    for (const item of items) {
      const el = stateEl(item.kind, item.slug);
      const state = progress.stateOf(item);
      if (!el || state === 'not-started') continue;
      el.dataset.state = state;
      el.textContent = state === 'complete' ? `✓ ${t('progress.complete')}` : t('progress.inProgress');
    }
    const bar = meter.querySelector('progress');
    if (bar) {
      bar.max = Math.max(progress.requiredTotal, 1);
      bar.value = progress.requiredDone;
    }
    const label = meter.querySelector('[data-meter-label]');
    if (label) {
      label.textContent = progress.complete
        ? t('progress.pathComplete')
        : t('progress.meter', { done: String(progress.requiredDone), total: String(progress.requiredTotal) });
    }
    setMeter('ready');
    // Start → Continue (the next Item) or Review (a complete Path), in the bar and under the breadcrumbs.
    for (const { link } of links) {
      if (progress.next) {
        link.href = progress.next.url;
        if (items.some((item) => progress.stateOf(item) !== 'not-started')) link.textContent = t('progress.continue');
      } else if (progress.complete) {
        link.textContent = t('progress.review');
      }
    }
  };

  meter.querySelector('[data-progress-retry]')?.addEventListener('click', () => void load());
  // The browser may restore this page after a Lesson is finished or the Learner signs out.
  window.addEventListener('pagehide', (event) => {
    request++;
    if (event.persisted) reset();
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) void load(); });
  void load(true);
}
