import type { ItemSummary, PathPage } from '@hwdojo/content';
import { deriveProgress, type ItemState, type PathProgress } from '@hwdojo/content/progress';
import { HttpError } from './failure.ts';
import { learningApi, type ItemProgressDto } from './learning-api.ts';
import { fill, lookupSession, messages, sessionState } from './session.ts';

type RoadmapPath = Pick<PathPage, 'slug' | 'title' | 'url' | 'modules'>;
type Action = 'start' | 'continue' | 'review';
type Key = `${'progress' | 'roadmap'}.${Action}` | 'progress.complete' | 'progress.inProgress'
  | 'progress.meter' | 'progress.pathComplete' | 'roadmap.completed';

const data = document.getElementById('roadmap-data');
const root = document.querySelector<HTMLElement>('[data-roadmap]');
if (root && data?.textContent) {
  const paths = JSON.parse(data.textContent) as RoadmapPath[];
  if (paths.length) setup(root, paths);
}

// Each response includes activity on every lab. Only items in this group count as a start.
function groupState(items: ItemSummary[], progress?: PathProgress, complete = false): ItemState | undefined {
  if (!progress) return;
  if (complete) return 'complete';
  return items.some((item) => progress.stateOf(item) !== 'not-started') ? 'in-progress' : 'not-started';
}

function mark(el: HTMLElement, state?: ItemState, next = false) {
  if (state) el.dataset.state = state;
  else delete el.dataset.state;
  el.toggleAttribute('data-next', next);
}

function setup(root: HTMLElement, paths: RoadmapPath[]) {
  const strings = messages<Key>('roadmap-messages');
  const tally = (key: 'progress.meter' | 'roadmap.completed', done: number, total: number) =>
    fill(strings[key], { done: String(done), total: String(total) });
  const text = (el: HTMLElement, selector: string, value: string) => {
    const field = el.querySelector(selector);
    if (field) field.textContent = value;
  };

  function render(saved?: Map<RoadmapPath, PathProgress>, recent?: string | null) {
    const entries = paths.map((path) => {
      const progress = saved?.get(path);
      const items = path.modules.flatMap((m) => m.items);
      const state = groupState(items, progress, progress?.complete);
      const action: Action = state === 'complete' ? 'review' : state === 'in-progress' ? 'continue' : 'start';
      const target = progress?.complete ? path : progress?.next ?? items[0] ?? path;
      return { path, progress, state, action, target, hasItems: items.length > 0 };
    });
    // Prefer a path already underway. Optional items never hold up moving to the next path.
    const candidates = entries.filter((e) => e.hasItems);
    const current = candidates.find((e) => e.state === 'in-progress' && e.path.slug === recent)
      ?? candidates.find((e) => e.state === 'in-progress')
      ?? candidates.find((e) => e.state === 'not-started') ?? candidates[0] ?? entries[0]!;
    const next = current.progress?.complete ? null : current.progress?.next;
    const done = entries.filter((e) => e.progress?.complete).length;
    const resume = root.querySelector<HTMLAnchorElement>('a[data-resume]');
    if (resume) resume.href = current.target.url;
    text(root, '[data-resume-title]', current.target.title);
    text(root, '[data-resume-action]', strings[`roadmap.${current.action}`]);
    text(root, '[data-roadmap-total]', saved ? tally('roadmap.completed', done, paths.length) : '');

    for (const { path, progress, state, action, target } of entries) {
      const card = root.querySelector<HTMLElement>(`[data-roadmap-path="${CSS.escape(path.slug)}"]`)!;
      mark(card, state);
      const bar = card.querySelector('progress');
      if (bar && progress) {
        bar.max = Math.max(1, progress.requiredTotal);
        bar.value = progress.requiredDone;
      } else bar?.removeAttribute('value');
      const label = !progress ? '' : progress.complete ? strings['progress.pathComplete']
        : tally('progress.meter', progress.requiredDone, progress.requiredTotal);
      text(card, '[data-tally]', label);
      const link = card.querySelector<HTMLAnchorElement>('a[data-path-next]');
      if (link) link.href = target.url;
      text(card, '[data-next-action]', strings[`progress.${action}`]);
      text(card, '[data-next-title]', target.title);

      for (const [index, mod] of path.modules.entries()) {
        const group = card.querySelector<HTMLElement>(`[data-roadmap-module="${CSS.escape(mod.slug)}"]`)!;
        mark(group, groupState(mod.items, progress, progress?.modules[index]?.complete), !!next && mod.items.includes(next));
        for (const item of mod.items) {
          const key = CSS.escape(`${item.kind}:${item.slug}`);
          const row = group.querySelector<HTMLElement>(`[data-roadmap-item="${key}"]`)!;
          const status = progress?.stateOf(item);
          mark(row, status, item === next);
          const statusLabel = status === 'complete' ? strings['progress.complete'] : status === 'in-progress' ? strings['progress.inProgress'] : '';
          text(row, '[data-item-status]', statusLabel);
        }
      }
    }
  }

  const setState = (state: 'idle' | 'loading' | 'visitor' | 'failed' | 'ready') => {
    root.dataset.state = state;
    root.setAttribute('aria-busy', String(state === 'idle' || state === 'loading'));
  };
  // Keep a partial or stale response from changing the recommendation or claiming a zero.
  let request = 0;
  async function load(first = false) {
    const id = ++request;
    const pending = setTimeout(() => { if (id === request) setState('loading'); }, 300);
    try {
      const session = await (first ? sessionState() : lookupSession());
      if (id !== request) return;
      if (session.kind !== 'signed-in') {
        render();
        return setState(session.kind === 'unknown' ? 'failed' : 'visitor');
      }
      const { items, recent } = await learningApi.roadmap();
      if (id !== request) return;
      // Lessons are scoped to their path. A lab can count in more than one path.
      const lessons = new Map<string, ItemProgressDto[]>();
      const labs: ItemProgressDto[] = [];
      for (const item of items) {
        if (item.kind === 'lab') labs.push(item);
        else {
          if (!lessons.has(item.path)) lessons.set(item.path, []);
          lessons.get(item.path)!.push(item);
        }
      }
      const saved = new Map(paths.map((path) => [
        path, deriveProgress(path, [...(lessons.get(path.slug) ?? []), ...labs]),
      ]));
      render(saved, recent);
      setState('ready');
    } catch (error) {
      if (id !== request) return;
      render();
      setState(error instanceof HttpError && error.status === 401 ? 'visitor' : 'failed');
    } finally {
      clearTimeout(pending);
    }
  }
  root.querySelector('[data-roadmap-retry]')?.addEventListener('click', () => void load());
  window.addEventListener('pagehide', (event) => {
    request++;
    if (event.persisted) {
      render();
      setState('idle');
    }
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) void load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void load(); });
  void load(true);
}
