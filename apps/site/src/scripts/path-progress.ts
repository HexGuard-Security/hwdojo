import type { PathPage } from '@hwdojo/content';
import { deriveProgress } from '@hwdojo/content/progress';
import { learningApi } from './learning-api.ts';
import { fill, messages, sessionState } from './session.ts';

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

  const load = async () => {
    const pending = setTimeout(() => {
      setMeter('loading');
      for (const item of items) {
        const el = stateEl(item.kind, item.slug);
        if (el) el.dataset.state = 'loading';
      }
    }, PLACEHOLDER_DELAY_MS);
    const result = await learningApi
      .progress(path.slug)
      .catch(() => null)
      .finally(() => clearTimeout(pending));
    for (const item of items) {
      const el = stateEl(item.kind, item.slug);
      if (el) {
        el.dataset.state = '';
        el.textContent = '';
      }
    }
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
    for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-continue]')) {
      if (progress.next) {
        link.href = progress.next.url;
        if (items.some((item) => progress.stateOf(item) !== 'not-started')) link.textContent = t('progress.continue');
      } else if (progress.complete) {
        link.textContent = t('progress.review');
      }
    }
  };

  const session = await sessionState();
  if (session.kind === 'signed-out') setMeter('visitor');
  else if (session.kind === 'signed-in') {
    meter.querySelector<HTMLButtonElement>('[data-progress-retry]')?.addEventListener('click', () => {
      setMeter('idle');
      void load();
    });
    await load();
  }
}
