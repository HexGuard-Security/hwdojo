// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ItemProgressDto } from './learning-api.ts';
import type { SessionState } from './session.ts';

const api = vi.hoisted(() => ({ progress: vi.fn() }));
const session = vi.hoisted(() => ({ first: vi.fn(), again: vi.fn(), terms: vi.fn() }));
vi.mock('./learning-api.ts', () => ({ learningApi: api }));
vi.mock('./session.ts', async (original) => ({
  ...await original<typeof import('./session.ts')>(),
  sessionState: session.first,
  lookupSession: session.again,
  termsStep: session.terms,
}));

const signedIn: SessionState = { kind: 'signed-in', user: { id: 'u', name: 'Ada', email: 'ada@example.com' } };
const slugs = ['one', 'two', 'three'];
const url = (slug: string) => `/paths/path/${slug}`;
const saved = (...complete: string[]): { items: ItemProgressDto[] } => ({
  items: complete.map((slug) => ({ kind: 'lesson', slug, state: 'complete' })),
});
const keys = ['progress.complete', 'progress.inProgress', 'progress.meter', 'progress.continue', 'progress.pathComplete', 'progress.review'] as const;
const json = (id: string, data: unknown) => `<script type="application/json" id="${id}">${JSON.stringify(data)}</script>`;

const el = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const meter = () => el('[data-path-meter]');
const count = () => el('[data-meter-label]').textContent;
const retry = () => el('[data-progress-retry]').click();
const itemStates = () => slugs.map((slug) => el(`[data-item-state="lesson:${slug}"]`).textContent);
const link = () => [el('[data-continue]').getAttribute('href'), el('[data-continue]').textContent];
const done = `✓ ${t('progress.complete')}`;
const tally = (n: number) => t('progress.meter', { done: String(n), total: '3' });
const shows = (state: string) => vi.waitFor(() => expect(meter().dataset.state).toBe(state));

// Each open page adds window listeners; drop them so an earlier page can't answer for a later one.
let page: AbortController;
async function open() {
  vi.resetModules();
  document.body.innerHTML = `
    <a href="${url('one')}" data-continue>${t('progress.start')}</a>
    <div data-path-meter data-state="idle" aria-busy="true">
      <progress></progress><p data-meter-label></p>
      <button data-progress-retry>${t('progress.tryAgain')}</button>
    </div>
    ${slugs.map((slug) => `<span data-item-state="lesson:${slug}"></span>`).join('')}
    ${json('path-data', { slug: 'path', modules: [{ slug: 'module', items: slugs.map((slug) => ({ kind: 'lesson', slug, url: url(slug), optional: false })) }] })}
    ${json('path-messages', Object.fromEntries(keys.map((k) => [k, t(k, { done: '{done}', total: '{total}' })])))}`;
  await import('./path-progress.ts');
}
const move = (type: 'pagehide' | 'pageshow') => window.dispatchEvent(new PageTransitionEvent(type, { persisted: true }));
function comeBack() {
  move('pagehide');
  move('pageshow');
}
function expectNoProgress() {
  expect(itemStates()).toEqual(['', '', '']);
  expect(count()).toBe('');
  expect(el('progress').hasAttribute('value')).toBe(false);
  expect(link()).toEqual([url('one'), t('progress.start')]);
}

beforeEach(() => {
  page = new AbortController();
  const add = window.addEventListener.bind(window);
  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject) =>
    add(type, listener, { signal: page.signal }));
  // jsdom has no CSS.escape. These slugs need no escaping inside a quoted selector.
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  api.progress.mockReset();
  session.first.mockReset().mockResolvedValue(signedIn);
  session.again.mockReset().mockResolvedValue(signedIn);
  session.terms.mockReset().mockReturnValue(null);
});
afterEach(() => {
  page.abort();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shows newly completed Items and the next Continue link on a restored page', async () => {
  api.progress.mockResolvedValueOnce(saved('one')).mockResolvedValueOnce(saved('one', 'two'));
  await open();
  await shows('ready');
  expect(count()).toBe(tally(1));
  expect(link()).toEqual([url('two'), t('progress.continue')]);

  comeBack();
  await vi.waitFor(() => expect(count()).toBe(tally(2)));
  expect(itemStates()).toEqual([done, done, '']);
  expect(el<HTMLProgressElement>('progress').value).toBe(2);
  expect(link()).toEqual([url('three'), t('progress.continue')]);
  expect(session.again).toHaveBeenCalledOnce();
});

it('shows Review with the original link once the Path is complete, and Start again if nothing is saved', async () => {
  api.progress.mockResolvedValueOnce(saved('one', 'two')).mockResolvedValueOnce(saved(...slugs)).mockResolvedValueOnce(saved());
  await open();
  await shows('ready');
  comeBack();
  await vi.waitFor(() => expect(count()).toBe(t('progress.pathComplete')));
  expect(link()).toEqual([url('one'), t('progress.review')]);

  comeBack();
  await vi.waitFor(() => expect(count()).toBe(tally(0)));
  expect(link()).toEqual([url('one'), t('progress.start')]);
});

it('clears earlier Progress when the Learner has signed out', async () => {
  api.progress.mockResolvedValueOnce(saved('one', 'two'));
  await open();
  await shows('ready');
  session.again.mockResolvedValue({ kind: 'signed-out' });
  move('pagehide');
  expectNoProgress();
  move('pageshow');
  await shows('visitor');
  expectNoProgress();
  expect(api.progress).toHaveBeenCalledOnce();
});

it('says a reload failed, without old Progress, and recovers with one request per retry', async () => {
  api.progress.mockResolvedValueOnce(saved('one')).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(saved('one', 'two'));
  await open();
  await shows('ready');
  comeBack();
  await shows('failed');
  expectNoProgress();

  retry();
  await shows('ready');
  expect(count()).toBe(tally(2));
  expect(api.progress).toHaveBeenCalledTimes(3);
});

it('can retry a failed session check after a first visit signed out', async () => {
  session.first.mockResolvedValue({ kind: 'signed-out' });
  session.again.mockResolvedValueOnce({ kind: 'unknown' });
  api.progress.mockResolvedValueOnce(saved('one'));
  await open();
  await shows('visitor');
  comeBack();
  await shows('failed');
  expect(api.progress).not.toHaveBeenCalled();
  retry();
  await shows('ready');
  expect(count()).toBe(tally(1));
});

it('ignores an earlier answer that arrives after a newer one', async () => {
  const old = Promise.withResolvers<{ items: ItemProgressDto[] }>();
  api.progress.mockReturnValueOnce(old.promise).mockResolvedValueOnce(saved('one', 'two'));
  await open();
  await vi.waitFor(() => expect(api.progress).toHaveBeenCalledOnce());
  comeBack();
  await shows('ready');
  old.resolve(saved('one'));
  await new Promise((resolve) => setTimeout(resolve));
  expect(count()).toBe(tally(2));
  expect(link()).toEqual([url('three'), t('progress.continue')]);
});

it('shows the placeholder only after 300 ms, and never a count before the answer', async () => {
  vi.useFakeTimers();
  const answer = Promise.withResolvers<{ items: ItemProgressDto[] }>();
  api.progress.mockReturnValueOnce(answer.promise);
  await open();
  await vi.advanceTimersByTimeAsync(299);
  expect(meter().dataset.state).toBe('idle');
  await vi.advanceTimersByTimeAsync(1);
  expect(meter().dataset.state).toBe('loading');
  expect(count()).toBe('');
  answer.resolve(saved());
  await vi.advanceTimersByTimeAsync(0);
  expect(meter().dataset.state).toBe('ready');
  expect(count()).toBe(tally(0));
});

/** The failure as shown: not busy, no Progress, and the links as built. */
async function expectFailed() {
  await shows('failed');
  expect(meter().getAttribute('aria-busy')).toBe('false');
  expectNoProgress();
}

it('says so when the session is unknown on load, then loads Progress on Try Again', async () => {
  session.first.mockResolvedValue({ kind: 'unknown' });
  api.progress.mockResolvedValueOnce(saved('one'));
  await open();
  await expectFailed();
  expect(session.again).not.toHaveBeenCalled();
  expect(api.progress).not.toHaveBeenCalled();

  retry();
  await shows('ready');
  expect(meter().getAttribute('aria-busy')).toBe('false');
  expect(count()).toBe(tally(1));
  expect(link()).toEqual([url('two'), t('progress.continue')]);
  expect(session.first).toHaveBeenCalledOnce();
  expect(session.again).toHaveBeenCalledOnce();
});

it('shows the sign-in line when Try Again finds the Learner signed out', async () => {
  session.first.mockResolvedValue({ kind: 'unknown' });
  session.again.mockResolvedValue({ kind: 'signed-out' });
  await open();
  await expectFailed();
  retry();
  await shows('visitor');
  expect(meter().getAttribute('aria-busy')).toBe('false');
  expectNoProgress();
  expect(api.progress).not.toHaveBeenCalled();
});

it('shows the failure again when the session is still unknown, and can still recover', async () => {
  session.first.mockResolvedValue({ kind: 'unknown' });
  session.again.mockResolvedValueOnce({ kind: 'unknown' });
  api.progress.mockResolvedValueOnce(saved('one'));
  await open();
  await expectFailed();
  retry();
  expect(meter().dataset.state).toBe('idle');
  await expectFailed();
  expect(api.progress).not.toHaveBeenCalled();
  retry();
  await shows('ready');
  expect(session.again).toHaveBeenCalledTimes(2);
});

it('recovers from a failed Progress request on the first visit', async () => {
  api.progress.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(saved('one'));
  await open();
  await expectFailed();
  retry();
  await shows('ready');
  expect(count()).toBe(tally(1));
  expect(api.progress).toHaveBeenCalledTimes(2);
});

it('lets only the newest Try Again change the page', async () => {
  const old = Promise.withResolvers<SessionState>();
  session.first.mockResolvedValue({ kind: 'unknown' });
  session.again.mockReturnValueOnce(old.promise);
  api.progress.mockResolvedValueOnce(saved('one'));
  await open();
  await expectFailed();
  retry();
  retry();
  await shows('ready');
  old.resolve({ kind: 'unknown' });
  await new Promise((resolve) => setTimeout(resolve));
  expect(meter().dataset.state).toBe('ready');
  expect(count()).toBe(tally(1));
  expect(api.progress).toHaveBeenCalledOnce();
});

it('sends an Account without the Terms to accept them on Try Again', async () => {
  // jsdom can't leave the page, but a new hash shows where location.replace() was sent.
  session.terms.mockReturnValue('#terms');
  session.first.mockResolvedValue({ kind: 'unknown' });
  session.again.mockResolvedValue({ kind: 'terms' });
  await open();
  await expectFailed();
  expect(session.terms).not.toHaveBeenCalled();
  retry();
  await vi.waitFor(() => expect(location.hash).toBe('#terms'));
  expect(session.terms).toHaveBeenCalledExactlyOnceWith({ kind: 'terms' }, location.pathname);
  expect(api.progress).not.toHaveBeenCalled();
  history.replaceState(null, '', location.pathname);
});
