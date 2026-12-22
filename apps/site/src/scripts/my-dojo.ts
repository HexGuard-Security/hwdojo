import { dashboard, type DojoSnapshot, type DojoCatalog, type PickMode, type StudyItem } from '../lib/dojo.ts';
import { renderActivity } from './dojo-activity.ts';
import { renderWorkbench } from './dojo-workbench.ts';
import { resumeSection } from './lesson-place.ts';
import { savedArticlesKey, savedSlugs } from './saved-articles.ts';
import { fill, lookupSession, sessionState, type SessionUser } from './session.ts';

const { catalog, strings } = JSON.parse(document.getElementById('dojo-catalog')!.textContent!) as {
  catalog: DojoCatalog; strings: Record<string, string>;
};
const t = (key: string, values: Record<string, string> = {}) => fill(strings['dojo.' + key]!, values);
const root = document.querySelector<HTMLElement>('[data-dojo]')!;
const get = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
const text = (selector: string, value: string) => { get(selector).textContent = value; };
const summary = (count: { done: number; total: number }, format = 'ratio') =>
  t(format, { done: String(count.done), total: String(count.total) });
const main = get('[data-dashboard]');
const error = get('[data-error]');
const loading = get('[data-loading]');
const duration = (item: StudyItem) => t('minutes', { n: String(item.minutes) });
const kind = (item: StudyItem) => t(item.kind === 'lab' ? 'labKind' : 'lessonKind');
type Overview = ReturnType<typeof dashboard>;

function renderSaved() {
  const shelf = get('[data-saved-list]');
  const links = new Map(Array.from(shelf.querySelectorAll<HTMLElement>('[data-saved-slug]'), (link) => [link.dataset.savedSlug!, link]));
  for (const link of links.values()) link.hidden = true;
  const saved = Array.from(savedSlugs()).reverse().filter((slug) => links.has(slug));
  for (const slug of saved.slice(0, 3)) {
    const link = links.get(slug)!;
    link.hidden = false;
    shelf.append(link);
  }
  get('[data-empty-shelf]').hidden = !!saved.length;
  get('[data-view-saved]').hidden = !saved.length;
}

function renderCoverage(view: Overview) {
  const { tracks, coverage, lessons, labs } = view;
  const percent = coverage.total ? 100 * coverage.done / coverage.total : 0;
  text('[data-percent]', (percent > 0 && percent < 1 ? '<1' : Math.floor(percent)) + '%');
  get('[data-arc]').setAttribute('stroke-dasharray', percent + ' 100');
  text('[data-required]', summary(coverage, 'total'));
  text('[data-count="paths"]', summary({ done: tracks.filter((track) => track.finished).length, total: tracks.filter((track) => track.total).length }));
  text('[data-count="lessons"]', summary(lessons));
  text('[data-count="labs"]', summary(labs));
}

function renderSkills({ skills, lead }: Overview) {
  const points = skills.map(({ done, total }, i) => {
    const radius = total ? 87 * done / total : 0;
    return [110 + radius * Math.sin(i * Math.PI / 3), 110 - radius * Math.cos(i * Math.PI / 3)].join(',');
  });
  get('[data-radar]').setAttribute('points', points.join(' '));
  function select(area: string) {
    for (const button of root.querySelectorAll<HTMLElement>('[data-area]')) {
      button.setAttribute('aria-pressed', String(button.dataset.area === area));
    }
    for (const axis of root.querySelectorAll<SVGElement>('[data-axis]')) axis.classList.toggle('selected', axis.dataset.axis === area);
    const skill = skills.find((entry) => entry.area === area);
    const link = get<HTMLAnchorElement>('[data-skill-link]');
    link.hidden = !skill?.example;
    get('[data-skill-none]').hidden = !link.hidden;
    if (skill?.example) {
      link.href = skill.example.target;
      link.querySelector('span')!.textContent = skill.example.title;
    }
  }
  for (const skill of skills) {
    const button = get<HTMLButtonElement>('[data-area="' + skill.area + '"]');
    button.disabled = !skill.total;
    button.querySelector('strong')!.textContent = skill.total ? summary(skill) : '–';
    button.onclick = () => select(skill.area);
  }
  select(skills.find((s) => s.area === lead?.area && s.total)?.area ?? skills.find((s) => s.total)?.area ?? '');
}

function achievements(view: Overview, snapshot: DojoSnapshot) {
  const milestones: { title: string; at: string }[] = [];
  const add = (key: string, at?: string | null) => { if (at) milestones.push({ title: t(key), at }); };
  const byDate = [...view.finished].reverse();
  const lessons = byDate.filter((item) => item.kind === 'lesson');
  const labs = byDate.filter((item) => item.kind === 'lab');
  add('firstLesson', lessons[0]?.progress?.completedAt);
  add('firstLab', labs[0]?.progress?.completedAt);
  add('tenLessons', lessons[9]?.progress?.completedAt);
  add('fiveLabs', labs[4]?.progress?.completedAt);
  const dates = view.tracks.filter((track) => track.finished).map((track) => {
    const path = catalog.paths.find((p) => p.slug === track.slug)!;
    const entries = view.finished.filter((item) => path.items.some((resource) =>
      !resource.optional && resource.kind === item.kind && resource.slug === item.slug &&
      (item.kind === 'lab' || track.slug === item.path)));
    return entries[0]?.progress?.completedAt;
  }).filter((date): date is string => !!date).sort();
  add('firstPath', dates[0]);
  if (view.coverage.total && view.coverage.total === view.coverage.done) {
    add('trackStar', view.finished.find((item) => item.required)?.progress?.completedAt);
  }
  const list = get('[data-earned]');
  const template = get<HTMLTemplateElement>('[data-award-template]');
  const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  list.replaceChildren();
  for (const award of milestones.sort((a,b) => b.at.localeCompare(a.at))) {
    const row = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    row.querySelector('span')!.textContent = award.title;
    const when = row.querySelector('time')!;
    when.dateTime = award.at;
    when.textContent = dateFormat.format(new Date(award.at));
    list.append(row);
  }
  get('[data-no-awards]').hidden = !!milestones.length;
  const rank = snapshot.cohort;
  text('[data-rank]', rank ? t('ranking', { rank: String(rank.rank), total: String(rank.total) }) : '');
  text('[data-rank-note]', t(rank ? 'rankAbout' : view.labs.done ? 'rankSmall' : 'rankFirst'));
}

function render(user: SessionUser, snapshot: DojoSnapshot) {
  const view = dashboard(catalog, snapshot);
  const { lead, recent, tracks } = view;
  const target = (item: StudyItem) => item.kind === 'lesson' && item.progress?.state === 'in-progress'
    ? resumeSection(user.id, item.target) : item.target;
  const name = user.name.trim().split(/\s+/)[0];
  text('[data-welcome]', name && !name.includes('@') ? t(recent.length ? 'back' : 'welcome', { name }) : t('greeting'));
  text('[data-plan]', t(snapshot.hasPass ? 'pass' : 'free'));
  const track = tracks.find((entry) => entry.slug === lead?.path);
  get('[data-track-block]').hidden = !track?.total;
  if (track?.total) {
    const path = get<HTMLAnchorElement>('[data-track]');
    path.href = track.url;
    path.textContent = track.title;
    text('[data-tally]', summary(track));
    const progress = get<HTMLProgressElement>('[data-track-meter]');
    progress.max = track.total;
    progress.value = track.done;
    progress.setAttribute('aria-label', summary(track, 'trackProgress'));
  }
  const link = get<HTMLAnchorElement>('[data-continue]');
  link.hidden = get('.lead-meta').hidden = !lead;
  if (lead) {
    const review = lead.progress?.state === 'complete';
    const resume = lead.progress?.state === 'in-progress';
    text('[data-direction]', t(review ? 'review' : resume ? 'resume' : recent.length ? 'next' : 'start'));
    text('[data-next-title]', lead.title);
    text('.lead-copy [data-kind]', kind(lead));
    text('.lead-copy [data-time]', duration(lead));
    link.href = target(lead);
    text('[data-continue] span', t(review ? 'revisit' : lead.kind === 'lab' ? resume ? 'bench' : 'lab' : resume ? 'read' : 'startLesson'));
  } else text('[data-next-title]', t('empty'));

  const mode = get<HTMLSelectElement>('[data-mode]');
  const picks = get('[data-picks]');
  function suggest() {
    const list = view.suggestions(mode.value as PickMode).slice(0, 3);
    const reason = mode.value === 'practice' ? 'reasonLab' : mode.value === 'short' ? 'reasonShort'
      : mode.value === 'review' ? 'reasonReview' : !recent.length ? 'reasonFirst'
      : list[0]?.progress ? 'reasonContinue' : 'reasonNext';
    text('[data-reason]', list.length ? t(reason) : '');
    get('[data-empty]').hidden = !!list.length;
    picks.replaceChildren();
    for (const item of list) {
      const row = get<HTMLTemplateElement>('[data-pick-template]').content.firstElementChild!.cloneNode(true) as HTMLElement;
      row.dataset.kind = item.kind;
      row.querySelector('a')!.href = target(item);
      row.querySelector('strong')!.textContent = item.title;
      row.querySelector('small')!.textContent = [kind(item), duration(item), item.progress?.state === 'in-progress' ? t('progress') : item.track?.title].filter(Boolean).join(' · ');
      picks.append(row);
    }
  }
  mode.onchange = suggest;
  suggest();
  renderCoverage(view);
  renderSkills(view);
  renderWorkbench(get('[data-dojo-workbench]'), snapshot.items, snapshot.hasPass);
  renderActivity(get('[data-dojo-activity]'), snapshot.events);
  achievements(view, snapshot);
  renderSaved();
}

let revision = 0;
let owner: string | undefined;
const signIn = () => location.replace('/sign-in?next=%2Fmy-dojo');
async function load(initial = false) {
  const id = ++revision;
  main.hidden = error.hidden = true;
  loading.hidden = false;
  try {
    const session = await (initial ? sessionState() : lookupSession());
    if (id !== revision) return;
    if (session.kind === 'unknown') throw new Error();
    if (session.kind === 'terms') return location.replace('/sign-in?step=terms&next=%2Fmy-dojo');
    if (session.kind !== 'signed-in') return signIn();
    if (owner && session.user.id !== owner) return location.reload();
    owner = session.user.id;
    const response = await fetch('/api/learning/dojo', { credentials: 'same-origin', cache: 'no-store' });
    if (id !== revision) return;
    if (response.status === 401 || response.status === 403) return signIn();
    if (!response.ok) throw new Error();
    const snapshot = await response.json() as DojoSnapshot;
    if (id !== revision) return;
    render(session.user, snapshot);
    main.removeAttribute('data-checking');
    loading.hidden = true;
    main.hidden = false;
  } catch {
    if (id === revision) {
      loading.hidden = true;
      error.hidden = false;
    }
  }
}

get('[data-retry]').onclick = () => void load();
window.addEventListener('storage', (event) => {
  if (!main.hidden && (event.key === savedArticlesKey || event.key === null)) renderSaved();
});
// Recheck the account when another tab may have signed out or switched learner.
// Keep the layout and the selected activity in place if nothing changed.
document.addEventListener('visibilitychange', async () => {
  if (main.hidden) return;
  if (document.hidden) {
    main.setAttribute('data-checking', '');
    return;
  }
  const id = ++revision;
  const session = await lookupSession();
  if (id !== revision || document.hidden) return;
  if (session.kind === 'signed-out') return signIn();
  if (session.kind !== 'signed-in') return void load();
  if (session.user.id !== owner) return location.reload();
  main.removeAttribute('data-checking');
});
window.addEventListener('pagehide', () => {
  ++revision;
  main.hidden = true;
});
window.addEventListener('pageshow', (event) => { if (event.persisted) void load(); });
void load(true);
