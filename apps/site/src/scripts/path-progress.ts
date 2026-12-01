import type { PathPage } from '@hwdojo/content';
import { deriveProgress } from '@hwdojo/content/progress';
import { learningApi } from './learning-api.ts';
import { currentUser, fill, messages } from './session.ts';

type Key = 'progress.complete' | 'progress.inProgress' | 'progress.meter' | 'progress.continue' | 'progress.pathComplete';

const dataEl = document.getElementById('path-data');
if (dataEl?.textContent) {
  const path = JSON.parse(dataEl.textContent) as PathPage;
  const strings = messages<Key>('path-messages');
  const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);

  const user = await currentUser();
  if (user) {
    const { items } = await learningApi.progress(path.slug).catch(() => ({ items: [] }));
    const progress = deriveProgress(path, items);

    for (const item of path.modules.flatMap((m) => m.items)) {
      const el = document.querySelector<HTMLElement>(`[data-item-state="${CSS.escape(`${item.kind}:${item.slug}`)}"]`);
      const state = progress.stateOf(item);
      if (!el || state === 'not-started') continue;
      el.hidden = false;
      el.dataset.state = state;
      el.textContent = state === 'complete' ? `✓ ${t('progress.complete')}` : t('progress.inProgress');
    }

    const meter = document.querySelector<HTMLElement>('[data-path-meter]');
    if (meter && progress.requiredTotal > 0) {
      meter.hidden = false;
      const bar = meter.querySelector('progress');
      if (bar) {
        bar.max = progress.requiredTotal;
        bar.value = progress.requiredDone;
      }
      const label = meter.querySelector('[data-meter-label]');
      if (label) {
        label.textContent = progress.complete
          ? t('progress.pathComplete')
          : t('progress.meter', { done: String(progress.requiredDone), total: String(progress.requiredTotal) });
      }
    }

    const cont = document.querySelector<HTMLAnchorElement>('[data-continue]');
    if (cont && progress.next) {
      cont.href = progress.next.url;
      cont.hidden = false;
    }
  }
}
