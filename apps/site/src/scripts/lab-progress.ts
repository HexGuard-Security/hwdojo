import type { LabPage } from '@hwdojo/content';
import type { MessageKey } from '@hwdojo/shared';
import { HttpError } from './failure.ts';
import { learningApi, type LabProgressDto } from './learning-api.ts';
import { fill, lookupSession, sessionState } from './session.ts';

type Lab = Pick<LabPage, 'slug' | 'url' | 'title' | 'benchUrl' | 'steps'> & { board: string };
type Config = { surface: 'catalog' | 'overview' | 'account' | 'home'; labs: Lab[]; labels: Partial<Record<MessageKey, string>> };
type Activity = LabProgressDto & { lab: Lab; next: number };

const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const data = document.getElementById('lab-progress-data');
if (data?.textContent) setUp(JSON.parse(data.textContent) as Config);

function setUp({ surface, labs, labels }: Config) {
  const t = (key: MessageKey, values: Record<string, string> = {}) => fill(labels[key] ?? '', values);
  const bySlug = new Map(labs.map((lab) => [lab.slug, lab]));
  const notice = get('[data-lab-notice]');
  const home = get<HTMLAnchorElement>('[data-home-lab]');
  const homeDefault = home && { href: home.href, label: home.textContent };
  const stepCount = (entry: Activity) => ({ n: String(entry.met.length), total: String(entry.lab.steps.length) });
  const resumeUrl = (lab: Lab) => lab.benchUrl + '#resume';

  function catalog(items: Activity[]) {
    const activity = new Map(items.map((item) => [item.slug, item]));
    for (const card of document.querySelectorAll<HTMLElement>('li[data-lab]')) {
      const entry = activity.get(card.dataset.lab!);
      const label = card.querySelector<HTMLElement>('[data-card-state]')!;
      const meter = card.querySelector<HTMLProgressElement>('progress')!;
      card.querySelector<HTMLElement>('[data-step-total]')!.hidden = Boolean(entry);
      label.hidden = !entry;
      if (!entry) {
        delete card.dataset.progress;
        meter.hidden = true;
        label.textContent = '';
        continue;
      }
      card.dataset.progress = entry.state;
      const complete = entry.state === 'complete';
      label.textContent = complete ? '✓ ' + t('progress.complete')
        : entry.next < 0 ? t('labProgress.pending')
        : entry.met.length ? t('labProgress.met', stepCount(entry)) : t('progress.inProgress');
      meter.hidden = !complete && entry.met.length === 0;
      meter.value = complete ? meter.max : entry.met.length;
    }
    const filter = get<HTMLSelectElement>('select[name="progress"]');
    if (filter) {
      filter.disabled = items.length === 0;
      filter.closest('label')!.hidden = filter.disabled;
      filter.dispatchEvent(new Event('progressready'));
    }
  }

  function overview(entry?: Activity) {
    const panel = get('[data-overview-progress]');
    const complete = entry?.state === 'complete';
    const locked = entry?.accessible === false;
    const passNote = get('.pass-note');
    if (passNote) passNote.hidden = Boolean(entry);
    panel.hidden = !entry;
    if (entry) {
      panel.dataset.complete = String(complete);
      get('[data-progress-label]').textContent = complete ? '✓ ' + t('labProgress.complete') : t('bench.resumeCount', stepCount(entry));
      const meter = panel.querySelector('progress')!;
      meter.value = entry.met.length;
      meter.hidden = complete;
      const note = get('[data-progress-note]');
      note.hidden = !locked && (complete || entry.next >= 0);
      note.textContent = locked ? t('labProgress.locked') : t('labProgress.flag');
    }
    for (const link of document.querySelectorAll<HTMLAnchorElement>('[data-lab-action]')) {
      link.href = !entry ? labs[0]!.benchUrl : locked ? '/pricing' : complete ? entry.lab.benchUrl : resumeUrl(entry.lab);
      link.querySelector('span')!.textContent = t(!entry ? 'lab.open' : locked ? 'labProgress.pass' : complete ? 'labProgress.review' : 'labProgress.resume');
    }
    for (const step of document.querySelectorAll<HTMLElement>('[data-lab-step]')) {
      const met = entry?.met.includes(step.dataset.labStep!) ?? false;
      const current = entry && !complete && entry.lab.steps[entry.next]?.slug === step.dataset.labStep;
      step.dataset.met = String(met);
      if (met) step.setAttribute('aria-label', step.querySelector('span')!.textContent + ' · ' + t('bench.met'));
      else step.removeAttribute('aria-label');
      if (current) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
      const next = step.querySelector('small')!;
      next.hidden = !current;
      next.textContent = current ? next.dataset.nextLabel! : '';
    }
  }

  function render(rows: LabProgressDto[], loaded = false) {
    // Match against the current page build. Only trusted static links and public titles go into the DOM.
    const items: Activity[] = [];
    for (const row of rows) {
      const lab = bySlug.get(row.slug);
      if (!lab) continue;
      const met = lab.steps.filter((step) => row.met.includes(step.slug)).map((step) => step.slug);
      items.push({ ...row, lab, met, next: lab.steps.findIndex((step) => !met.includes(step.slug)) });
    }
    if (surface === 'overview') return overview(items[0]);
    const last = items.find((entry) => entry.accessible && entry.state === 'in-progress');
    if (surface === 'home') {
      home.href = last ? resumeUrl(last.lab) : items.length ? '/labs' : homeDefault!.href;
      home.textContent = last ? t('labProgress.resume') : items.length ? t('labProgress.browse') : homeDefault!.label;
      if (last) home.setAttribute('aria-label', t('labProgress.resume') + ' · ' + last.lab.title);
      else home.removeAttribute('aria-label');
      return;
    }
    // A lapsed Pass never takes priority over an unfinished lab the learner can actually open.
    const featured = last ?? items.find((entry) => entry.state === 'in-progress') ?? items[0];
    const completed = items.filter((entry) => entry.state === 'complete').length;
    const total = t('labProgress.summary', { done: String(completed), total: String(labs.length) });
    if (surface === 'catalog') {
      catalog(items);
      get('[data-labs-hero]').toggleAttribute('data-personal', Boolean(featured));
      get('[data-resume]').hidden = !featured;
    } else {
      get('[data-account-lab]').hidden = !featured;
      const meter = get<HTMLProgressElement>('[data-account-meter]');
      meter.max = Math.max(1, labs.length);
      meter.value = completed;
      meter.hidden = !loaded;
    }
    get('[data-total]').textContent = loaded ? total : '';
    if (!featured) return;
    const { lab, accessible, next } = featured;
    get('[data-resume-title]').textContent = lab.title;
    const link = get<HTMLAnchorElement>('[data-continue-lab]');
    link.href = !accessible ? lab.url : last ? resumeUrl(lab) : lab.benchUrl;
    link.querySelector('span')!.textContent = t(!accessible ? 'labProgress.view' : last ? 'labProgress.resume' : 'labProgress.review');
    if (surface === 'catalog') {
      const secondary = get<HTMLAnchorElement>('[data-overview-link]');
      secondary.href = lab.url;
      secondary.hidden = !accessible;
      document.querySelector('[data-resume-board]')!.setAttribute('href', '#preview-' + lab.board);
      get('[data-next]').textContent = !accessible ? t('labProgress.locked') : !last ? '✓ ' + t('labProgress.complete')
        : next < 0 ? t('labProgress.flag')
        : t('labProgress.step', { n: String(next + 1), total: String(lab.steps.length) }) + ' · ' + lab.steps[next]!.title;
    }
  }

  // Never store personal progress in local storage or in the history entry. Drop stale responses
  // when a tab goes away and refresh saved work when returning from another tab or the bench.
  let request = 0;
  async function load(first = false) {
    const id = ++request;
    if (notice) notice.hidden = true;
    const session = await (first ? sessionState() : lookupSession());
    if (request !== id) return;
    if (session.kind !== 'signed-in') {
      render([]);
      if (notice && session.kind === 'unknown') notice.hidden = false;
      return;
    }
    try {
      const result = await learningApi.labs();
      if (id === request) render(result.items, true);
    } catch (error) {
      if (id !== request) return;
      render([]);
      if (notice && !(error instanceof HttpError && error.status === 401)) notice.hidden = false;
    }
  }
  notice?.querySelector('button')?.addEventListener('click', () => void load());
  window.addEventListener('pagehide', (event) => {
    request++;
    if (event.persisted) render([]);
  });
  window.addEventListener('pageshow', (event) => { if (event.persisted) void load(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void load(); });
  void load(true);
}
