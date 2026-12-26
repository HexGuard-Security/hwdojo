import { failureOf, showFailure } from './failure.ts';
import { learningApi } from './learning-api.ts';
import { fill, lookupSession, messages, sessionState, termsStep, type SessionState } from './session.ts';

const PLACEHOLDER_DELAY_MS = 300;

type Key =
  | 'checkpoint.correct'
  | 'checkpoint.incorrect'
  | 'checkpoint.passed'
  | 'checkpoint.notYet'
  | 'checkpoint.checking'
  | 'checkpoint.answered'
  | 'progress.done';

const root = document.querySelector<HTMLElement>('[data-lesson-progress]');
if (root) {
  const strings = messages<Key>('lesson-messages');
  const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);
  const path = root.dataset.path ?? '';
  const lesson = root.dataset.lesson ?? '';
  const status = root.querySelector<HTMLElement>('[data-progress-status]');
  const form = root.querySelector<HTMLFormElement>('[data-checkpoint-form]');
  const markDone = root.querySelector<HTMLElement>('[data-mark-done]');
  const loadSlot = root.querySelector<HTMLElement>('[data-progress-load]');
  const setLoad = (state: 'idle' | 'loading' | 'failed') => {
    if (loadSlot) loadSlot.dataset.state = state;
  };
  /** Loads saved Progress with a placeholder after 300 ms; null when it fails (shown with Try Again). */
  const withPlaceholder = async <T,>(load: () => Promise<T>): Promise<T | null> => {
    const pending = setTimeout(() => setLoad('loading'), PLACEHOLDER_DELAY_MS);
    try {
      const value = await load();
      setLoad('idle');
      return value;
    } catch {
      setLoad('failed');
      return null;
    } finally {
      clearTimeout(pending);
    }
  };
  const say = (text: string, complete = false) => {
    if (!status) return;
    status.textContent = text;
    status.dataset.complete = String(complete);
    delete status.dataset.failure;
  };
  const fail = (problem: unknown) => {
    if (status) status.dataset.complete = 'false';
    showFailure(status, failureOf(problem));
  };

  const questions = [...(form?.querySelectorAll<HTMLFieldSetElement>('fieldset[data-question]') ?? [])];
  const count = form?.querySelector<HTMLElement>('[data-answered]');
  const meter = form?.querySelector<HTMLProgressElement>('[data-answered-meter]');
  const edited = new Set<string>();
  /** Questions edited since the last submission; its verdicts no longer describe their answers. */
  const editedSinceSubmit = new Set<string>();
  const resultFor = (id: string) => form?.querySelector<HTMLElement>(`[data-result-for="${CSS.escape(id)}"]`);
  const clearResult = (id: string) => {
    const el = resultFor(id);
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
    delete el.dataset.correct;
  };
  const showCount = () => {
    const answered = questions.filter((question) => question.dataset.kind === 'short'
      ? question.querySelector<HTMLInputElement>('input')?.value.trim()
      : question.querySelector('input:checked')).length;
    if (count) count.textContent = t('checkpoint.answered', { answered: String(answered), total: String(questions.length) });
    if (meter) meter.value = answered;
  };
  // Listens before the session is known, so saved answers never overwrite one entered while waiting.
  form?.addEventListener('input', (event) => {
    if (!(event.target instanceof HTMLInputElement)) return;
    edited.add(event.target.name);
    editedSinceSubmit.add(event.target.name);
    clearResult(event.target.name);
    showCount();
  });

  /** What Try Again repeats: the session check until the Learner is known, then loading what was saved. */
  let retry: () => Promise<void>;
  let retrying = false;
  const retryButton = root.querySelector<HTMLButtonElement>('[data-progress-retry]');
  retryButton?.addEventListener('click', () => {
    if (retrying) return;
    retrying = true;
    void retry().finally(() => {
      retrying = false;
    });
  });

  /** Everything only a signed-in Learner can use. Runs once: it replaces the session check in Try Again. */
  const setUp = () => {
    if (root.dataset.retired !== 'true') void learningApi.open(path, lesson).catch(() => {});

    if (form) {
      const restore = async () => {
        const saved = await withPlaceholder(() => learningApi.checkpoint(path, lesson));
        if (!saved) return;
        for (const [id, answer] of Object.entries(saved.answers)) {
          // A slow response or a retry must not overwrite an answer the learner just entered.
          if (edited.has(id)) continue;
          const values = Array.isArray(answer) ? answer : [answer];
          for (const input of form.querySelectorAll<HTMLInputElement>(`input[name="${CSS.escape(id)}"]`)) {
            if (input.type === 'text') input.value = String(answer);
            else input.checked = values.includes(input.value);
          }
        }
        showCount();
        if (saved.complete) say(t('checkpoint.passed'), true);
      };
      retry = restore;
      // The Checkpoint works whether or not saved answers load.
      const submitButton = form.querySelector<HTMLButtonElement>('[data-checkpoint-submit]');
      void restore().finally(() => {
        if (submitButton) submitButton.disabled = false;
      });

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        // Keep focus and guard implicit submissions from text answers too.
        if (!submitButton || submitButton.getAttribute('aria-disabled') === 'true') return;
        const answers: Record<string, string | string[]> = {};
        for (const fs of questions) {
          const id = fs.dataset.question ?? '';
          const kind = fs.dataset.kind;
          if (kind === 'short') {
            const v = fs.querySelector<HTMLInputElement>('input')?.value ?? '';
            if (v.trim()) answers[id] = v;
          } else if (kind === 'single') {
            const v = fs.querySelector<HTMLInputElement>('input:checked')?.value;
            if (v) answers[id] = v;
          } else {
            answers[id] = [...fs.querySelectorAll<HTMLInputElement>('input:checked')].map((i) => i.value);
          }
        }
        submitButton.setAttribute('aria-disabled', 'true');
        say(t('checkpoint.checking'));
        editedSinceSubmit.clear();
        try {
          const result = await learningApi.submit(path, lesson, answers);
          for (const r of result.results) {
            // A slow response must not label an answer the learner changed after submitting.
            if (editedSinceSubmit.has(r.id)) continue;
            const el = resultFor(r.id);
            if (!el) continue;
            el.hidden = false;
            el.dataset.correct = String(r.correct);
            el.textContent = `${t(r.correct ? 'checkpoint.correct' : 'checkpoint.incorrect')} ${r.explanation}`;
          }
          const correct = result.results.filter((r) => r.correct).length;
          say(
            result.passed ? t('checkpoint.passed') : t('checkpoint.notYet', { correct: String(correct), total: String(result.results.length) }),
            result.passed,
          );
        } catch (problem) {
          fail(problem); // the answers stay as the Learner left them
        } finally {
          submitButton.removeAttribute('aria-disabled');
        }
      });
    }

    if (markDone) {
      markDone.hidden = false;
      const button = markDone.querySelector<HTMLButtonElement>('[data-mark-done-button]');
      const showDone = () => {
        if (button) button.hidden = true;
        say(`✓ ${t('progress.done')}`, true);
      };
      const restoreDone = async () => {
        const result = await withPlaceholder(() => learningApi.progress(path));
        if (result?.items.some((i) => i.kind === 'lesson' && i.slug === lesson && i.state === 'complete')) showDone();
      };
      retry = restoreDone;
      void restoreDone();
      button?.addEventListener('click', async () => {
        // Native disabled can drop keyboard focus while the save is pending.
        if (button.getAttribute('aria-disabled') === 'true') return;
        button.setAttribute('aria-disabled', 'true');
        try {
          await learningApi.done(path, lesson);
          const hadFocus = document.activeElement === button;
          showDone();
          // The adjacent status already announces "Done" as a live region.
          if (hadFocus) markDone.querySelector<HTMLElement>('.saved')?.focus({ preventScroll: true });
        } catch (problem) {
          button.removeAttribute('aria-disabled');
          fail(problem);
        }
      });
    }
  };

  const visitor = root.querySelector<HTMLElement>('[data-visitor]');
  const show = (session: SessionState) => {
    if (session.kind === 'unknown') {
      // The Checkpoint stays readable, but nothing can be saved until the check succeeds.
      setLoad('failed');
    } else if (session.kind === 'signed-in') {
      setUp();
    } else {
      // Visitors read everything; the Checkpoint is replaced by a sign-in prompt.
      form?.closest('.checkpoint')?.setAttribute('hidden', '');
      visitor?.removeAttribute('hidden');
    }
  };
  retry = async () => {
    const hadFocus = document.activeElement === retryButton;
    // sessionState() keeps its answer for the page, so ask again.
    const session = await withPlaceholder(async () => {
      const state = await lookupSession();
      if (state.kind === 'unknown') throw new Error('The session is still unknown');
      return state;
    });
    if (session) {
      const to = termsStep(session, location.pathname + location.search);
      if (to) location.replace(to);
      show(session);
    }
    // The placeholder hides the focused button; keep a keyboard user's place unless they moved on.
    if (hadFocus && (document.activeElement === document.body || document.activeElement === retryButton)) {
      if (!session) retryButton?.focus();
      else if (session.kind === 'signed-out') visitor?.querySelector('a')?.focus();
    }
  };
  show(await sessionState());
}
