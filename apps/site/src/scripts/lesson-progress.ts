import { learningApi } from './learning-api.ts';
import { currentUser, fill, messages } from './session.ts';

type Key =
  | 'checkpoint.correct'
  | 'checkpoint.incorrect'
  | 'checkpoint.passed'
  | 'checkpoint.notYet'
  | 'checkpoint.checking'
  | 'progress.done'
  | 'progress.saveFailed';

const root = document.querySelector<HTMLElement>('[data-lesson-progress]');
if (root) {
  const strings = messages<Key>('lesson-messages');
  const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);
  const path = root.dataset.path ?? '';
  const lesson = root.dataset.lesson ?? '';
  const status = root.querySelector<HTMLElement>('[data-progress-status]');
  const form = root.querySelector<HTMLFormElement>('[data-checkpoint-form]');
  const markDone = root.querySelector<HTMLElement>('[data-mark-done]');
  const say = (text: string, complete = false) => {
    if (!status) return;
    status.textContent = text;
    status.dataset.complete = String(complete);
  };

  const user = await currentUser();
  if (!user) {
    // Visitors read everything; the Checkpoint is replaced by a sign-in prompt.
    form?.closest('.checkpoint')?.setAttribute('hidden', '');
    root.querySelector('[data-visitor]')?.removeAttribute('hidden');
  } else {
    if (root.dataset.retired !== 'true') void learningApi.open(path, lesson).catch(() => {});

    if (form) {
      const saved = await learningApi.checkpoint(path, lesson).catch(() => null);
      if (saved) {
        for (const [id, answer] of Object.entries(saved.answers)) {
          const values = Array.isArray(answer) ? answer : [answer];
          for (const input of form.querySelectorAll<HTMLInputElement>(`input[name="${CSS.escape(id)}"]`)) {
            if (input.type === 'text') input.value = String(answer);
            else input.checked = values.includes(input.value);
          }
        }
        if (saved.complete) say(t('checkpoint.passed'), true);
      }

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const answers: Record<string, string | string[]> = {};
        for (const fs of form.querySelectorAll<HTMLFieldSetElement>('fieldset[data-question]')) {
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
        const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
        if (button) button.disabled = true;
        say(t('checkpoint.checking'));
        try {
          const result = await learningApi.submit(path, lesson, answers);
          for (const r of result.results) {
            const el = form.querySelector<HTMLElement>(`[data-result-for="${CSS.escape(r.id)}"]`);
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
        } catch {
          say(t('progress.saveFailed'));
        } finally {
          if (button) button.disabled = false;
        }
      });
      const submit = form.querySelector<HTMLButtonElement>('[data-checkpoint-submit]');
      if (submit) submit.disabled = false;
    }

    if (markDone) {
      markDone.hidden = false;
      const button = markDone.querySelector<HTMLButtonElement>('[data-mark-done-button]');
      const showDone = () => {
        if (button) button.hidden = true;
        say(`✓ ${t('progress.done')}`, true);
      };
      const { items } = await learningApi.progress(path).catch(() => ({ items: [] }));
      if (items.some((i) => i.slug === lesson && i.state === 'complete')) showDone();
      button?.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await learningApi.done(path, lesson);
          showDone();
        } catch {
          button.disabled = false;
          say(t('progress.saveFailed'));
        }
      });
    }
  }
}
