// @vitest-environment jsdom
import { t } from '@hwdojo/shared';
import { expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  open: vi.fn(async () => ({})),
  progress: vi.fn(),
  done: vi.fn(),
  checkpoint: vi.fn(async () => ({ answers: {} })),
  submit: vi.fn(),
}));
vi.mock('./learning-api.ts', () => ({ learningApi: api }));
vi.mock('./session.ts', async (original) => ({
  ...await original<typeof import('./session.ts')>(),
  currentUser: async () => ({ id: 'u' }),
}));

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
