// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { beforeEach, expect, it, vi } from 'vitest';
import type { SessionState } from './session.ts';

const api = vi.hoisted(() => ({
  open: vi.fn(async () => ({})),
  progress: vi.fn(),
  done: vi.fn(),
  checkpoint: vi.fn(async (): Promise<{ answers: Record<string, string> }> => ({ answers: {} })),
  submit: vi.fn(),
}));
const session = vi.hoisted(() => ({ first: vi.fn(), again: vi.fn() }));
vi.mock('./learning-api.ts', () => ({ learningApi: api }));
vi.mock('./session.ts', async (original) => ({
  ...await original<typeof import('./session.ts')>(),
  sessionState: session.first,
  lookupSession: session.again,
}));

const signedIn: SessionState = { kind: 'signed-in', user: { id: 'u', name: 'Ada', email: 'ada@example.com' } };
beforeEach(() => {
  // jsdom has no CSS.escape. These question ids need no escaping inside a quoted selector.
  vi.stubGlobal('CSS', { escape: (value: string) => value });
  session.first.mockReset().mockResolvedValue(signedIn);
  session.again.mockReset().mockResolvedValue(signedIn);
  api.open.mockClear();
  api.checkpoint.mockClear();
  return () => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  };
});

async function lesson(complete = false) {
  vi.resetModules();
  document.body.innerHTML = `
    <button id="other">Next</button>
    <section data-lesson-progress data-lesson="lesson">
      <div data-mark-done hidden>
        <span class="saved" tabindex="-1">${t('progress.lessonComplete')}</span>
        <button data-mark-done-button>${t('progress.markDone')}</button>
      </div>
      <p role="status" data-progress-status></p>
    </section>
    <script type="application/json" id="lesson-messages">${JSON.stringify({ 'progress.done': t('progress.done') })}</script>
    <script type="application/json" id="failure-messages">${JSON.stringify({ 'failure.other': t('failure.other') })}</script>`;
  const button = document.querySelector<HTMLButtonElement>('[data-mark-done-button]')!;
  const saved = document.querySelector<HTMLElement>('.saved')!;
  const other = document.querySelector<HTMLButtonElement>('#other')!;
  const status = document.querySelector('[data-progress-status]')!;
  const pending = Promise.withResolvers<void>();
  api.done.mockReset().mockReturnValueOnce(pending.promise);
  api.progress.mockResolvedValue({ items: complete ? [{ kind: 'lesson', slug: 'lesson', state: 'complete' }] : [] });
  other.focus();
  await import('./lesson-progress.ts');
  return { button, saved, other, status, pending };
}

it('focuses the saved message once completion succeeds', async () => {
  const { button, saved, status, pending } = await lesson();
  button.focus();
  button.click();
  button.click();
  expect(api.done).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(button);
  pending.resolve();
  await vi.waitFor(() => expect(button.hidden).toBe(true));
  expect(status.textContent).toBe(`✓ ${t('progress.done')}`);
  expect(document.activeElement).toBe(saved);
});

it('restores completion without taking focus', async () => {
  const { button, other } = await lesson(true);
  await vi.waitFor(() => expect(button.hidden).toBe(true));
  expect(document.activeElement).toBe(other);
});

it('shows the failure and keeps the focused button usable for retry', async () => {
  const { button, status, pending } = await lesson();
  button.focus();
  button.click();
  pending.reject(new Error());
  await vi.waitFor(() => expect(status.textContent).toBe(t('failure.other')));
  expect(document.activeElement).toBe(button);
  expect(button.hidden).toBe(false);
  api.done.mockResolvedValueOnce({});
  button.click();
  await vi.waitFor(() => expect(button.hidden).toBe(true));
});

it('leaves focus on a control chosen during the save', async () => {
  const { button, other, pending } = await lesson();
  button.focus();
  button.click();
  other.focus();
  pending.resolve();
  await vi.waitFor(() => expect(button.hidden).toBe(true));
  expect(document.activeElement).toBe(other);
});

it('keeps Check Answers focused and ignores repeat submissions until retry', async () => {
  vi.resetModules();
  document.body.innerHTML = `
    <section data-lesson-progress>
      <form data-checkpoint-form>
        <button type="submit" disabled data-checkpoint-submit>Check Answers</button>
      </form>
      <p data-progress-status></p>
    </section>
    <script type="application/json" id="lesson-messages">{}</script>
    <script type="application/json" id="failure-messages">${JSON.stringify({ 'failure.other': t('failure.other') })}</script>`;
  const button = document.querySelector('button')!;
  const pending = Promise.withResolvers<void>();
  api.submit.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ passed: true, results: [] });
  await import('./lesson-progress.ts');
  await vi.waitFor(() => expect(button.disabled).toBe(false));
  button.focus();
  button.click();
  expect(button.disabled).toBe(false);
  expect(button.getAttribute('aria-disabled')).toBe('true');
  button.click();
  button.form!.requestSubmit();
  expect(api.submit).toHaveBeenCalledTimes(1);

  pending.reject(new Error());
  await vi.waitFor(() => expect(button.hasAttribute('aria-disabled')).toBe(false));
  expect(document.activeElement).toBe(button);
  button.click();
  expect(api.submit).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(button.hasAttribute('aria-disabled')).toBe(false));
  expect(document.activeElement).toBe(button);
});

/** A Lesson with a two-question Checkpoint, or with Mark as Done, opened with this first session answer. */
async function openWith(first: SessionState, kind: 'checkpoint' | 'plain' = 'checkpoint') {
  vi.resetModules();
  session.first.mockResolvedValue(first);
  const question = (id: string) => `
    <fieldset data-question="${id}" data-kind="single">
      <input type="radio" name="${id}" value="a"><input type="radio" name="${id}" value="b">
      <p data-result-for="${id}" hidden></p>
    </fieldset>`;
  document.body.innerHTML = `
    <section data-lesson-progress data-path="path" data-lesson="lesson">
      <p data-visitor hidden>${t('progress.signInPrompt')} <a href="/sign-in">${t('account.signIn')}</a></p>
      ${kind === 'checkpoint'
        ? `<div class="checkpoint"><form data-checkpoint-form>${question('one')}${question('two')}
            <span data-answered></span><button type="submit" disabled data-checkpoint-submit></button></form></div>`
        : '<div data-mark-done hidden><button data-mark-done-button></button></div>'}
      <p data-progress-status></p>
      <div data-progress-load data-state="idle"><button data-progress-retry>${t('progress.tryAgain')}</button></div>
    </section>
    <script type="application/json" id="lesson-messages">${JSON.stringify({ 'checkpoint.answered': '{answered}/{total}' })}</script>`;
  await import('./lesson-progress.ts');
}
const el = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const loadState = () => el('[data-progress-load]').dataset.state;
const submit = () => el<HTMLButtonElement>('[data-checkpoint-submit]');
const option = (name: string, value: string) => el<HTMLInputElement>(`input[name="${name}"][value="${value}"]`);
const retryButton = () => el<HTMLButtonElement>('[data-progress-retry]');
const settle = () => new Promise((resolve) => setTimeout(resolve));
function expectUnknown() {
  expect(loadState()).toBe('failed');
  expect(el('[data-visitor]').hidden).toBe(true);
  expect(el('.checkpoint').hidden).toBe(false);
  expect(submit().disabled).toBe(true);
}
function expectSignInPrompt() {
  expect(el('[data-visitor]').hidden).toBe(false);
  expect(el('.checkpoint').hidden).toBe(true);
  expect(loadState()).toBe('idle');
  expect(api.open).not.toHaveBeenCalled();
  expect(api.checkpoint).not.toHaveBeenCalled();
}

it('shows the sign-in prompt in place of the Checkpoint when signed out', async () => {
  await openWith({ kind: 'signed-out' });
  expectSignInPrompt();
  expect(session.again).not.toHaveBeenCalled();
});

it('says loading failed, and keeps the Checkpoint readable, when the session is unknown', async () => {
  await openWith({ kind: 'unknown' });
  expectUnknown();
  expect(api.open).not.toHaveBeenCalled();
  expect(api.checkpoint).not.toHaveBeenCalled();
});

it('sets up once through Try Again and keeps an answer chosen before the check succeeded', async () => {
  await openWith({ kind: 'unknown' });
  option('one', 'b').click();
  expect(el('[data-answered]').textContent).toBe('1/2');
  const check = Promise.withResolvers<SessionState>();
  session.again.mockReturnValueOnce(check.promise);
  api.checkpoint.mockRejectedValueOnce(new Error()).mockResolvedValueOnce({ answers: { one: 'a', two: 'a' } });
  retryButton().click();
  retryButton().click();
  expect(session.again).toHaveBeenCalledOnce();
  check.resolve(signedIn);
  await vi.waitFor(() => expect(submit().disabled).toBe(false));
  expect(el('[data-visitor]').hidden).toBe(true);

  // Saved answers failed to load: the same button now retries only those.
  expect(loadState()).toBe('failed');
  retryButton().click();
  await vi.waitFor(() => expect(loadState()).toBe('idle'));
  expect(session.again).toHaveBeenCalledOnce();
  expect(api.open).toHaveBeenCalledOnce();
  expect(api.checkpoint).toHaveBeenCalledTimes(2);
  expect(option('one', 'b').checked).toBe(true);
  expect(option('two', 'a').checked).toBe(true);

  api.submit.mockReset().mockResolvedValue({ passed: true, results: [] });
  submit().click();
  await settle();
  expect(api.submit).toHaveBeenCalledExactlyOnceWith('path', 'lesson', { one: 'b', two: 'a' });
});

it('keeps an answer chosen during the first session check', async () => {
  const check = Promise.withResolvers<SessionState>();
  api.checkpoint.mockResolvedValueOnce({ answers: { one: 'a', two: 'a' } });
  const opened = openWith(check.promise as unknown as SessionState);
  await vi.waitFor(() => expect(session.first).toHaveBeenCalledOnce());
  option('one', 'b').click();
  check.resolve(signedIn);
  await opened;
  await vi.waitFor(() => expect(submit().disabled).toBe(false));
  expect(option('one', 'b').checked).toBe(true);
  expect(option('two', 'a').checked).toBe(true);
});

it('shows the sign-in prompt, and moves focus to it, when Try Again finds the Learner signed out', async () => {
  await openWith({ kind: 'unknown' });
  session.again.mockResolvedValueOnce({ kind: 'signed-out' });
  retryButton().focus();
  retryButton().click();
  await vi.waitFor(() => expect(el('[data-visitor]').hidden).toBe(false));
  expectSignInPrompt();
  await vi.waitFor(() => expect(document.activeElement).toBe(el('[data-visitor] a')));
});

it('shows the failure again, with focus back on Try Again, when the session is still unknown', async () => {
  await openWith({ kind: 'unknown' });
  vi.useFakeTimers();
  const check = Promise.withResolvers<SessionState>();
  session.again.mockReturnValueOnce(check.promise);
  retryButton().focus();
  retryButton().click();
  await vi.advanceTimersByTimeAsync(300);
  expect(loadState()).toBe('loading');
  retryButton().blur(); // as browsers do when the placeholder hides the button
  check.resolve({ kind: 'unknown' });
  await vi.advanceTimersByTimeAsync(0);
  expectUnknown();
  expect(document.activeElement).toBe(retryButton());
  retryButton().click();
  await vi.advanceTimersByTimeAsync(0);
  expect(submit().disabled).toBe(false);
  expect(api.open).toHaveBeenCalledOnce();
});

it('sends an Account without the Terms to accept them after Try Again', async () => {
  await openWith({ kind: 'unknown' });
  const replace = vi.fn();
  vi.stubGlobal('location', { pathname: '/paths/path/lesson', search: '', replace });
  session.again.mockResolvedValueOnce({ kind: 'terms' });
  retryButton().click();
  await vi.waitFor(() => expect(replace).toHaveBeenCalledExactlyOnceWith('/sign-in?step=terms&next=%2Fpaths%2Fpath%2Flesson'));
  expect(api.open).not.toHaveBeenCalled();
});

it('keeps Mark as Done hidden until Try Again finds the Learner signed in', async () => {
  await openWith({ kind: 'unknown' }, 'plain');
  expect(loadState()).toBe('failed');
  expect(el('[data-mark-done]').hidden).toBe(true);
  expect(el('[data-visitor]').hidden).toBe(true);
  api.progress.mockReset().mockResolvedValue({ items: [] });
  retryButton().click();
  await vi.waitFor(() => expect(el('[data-mark-done]').hidden).toBe(false));
  expect(api.progress).toHaveBeenCalledOnce();
});
