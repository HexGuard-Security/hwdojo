import { failureOf, showFailure } from './failure.ts';
import { fill, messages } from './session.ts';

type Key = 'flag.checking' | 'flag.correct' | 'flag.wrong' | 'flag.limited';

/** Wires every Submit Flag form on the page. Emits `hwdojo:flag-accepted` on a correct Flag. */
export function setUpFlagForms(complete: boolean): void {
  const strings = messages<Key>('flag-messages');
  const t = (k: Key, v: Record<string, string> = {}) => fill(strings[k] ?? '', v);
  for (const form of document.querySelectorAll<HTMLFormElement>('[data-flag-form]')) {
    form.hidden = false;
    const done = form.querySelector<HTMLElement>('[data-flag-complete]');
    if (done) done.hidden = !complete;
    const input = form.querySelector<HTMLInputElement>('input');
    const result = form.querySelector<HTMLElement>('[data-flag-result]');
    const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const say = (text: string, correct = false) => {
      if (!result) return;
      result.dataset.correct = String(correct);
      delete result.dataset.failure;
      result.textContent = text;
    };
    const fail = (problem: unknown) => {
      if (result) result.dataset.correct = 'false';
      showFailure(result ?? null, failureOf(problem)); // the typed Flag stays in the field
    };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      // Native disabled can drop keyboard focus, so guard repeat presses and Enter in the field here.
      if (!button || button.getAttribute('aria-disabled') === 'true') return;
      const flag = input?.value ?? '';
      if (!flag.trim()) {
        input?.focus();
        return;
      }
      button.setAttribute('aria-disabled', 'true');
      say(t('flag.checking'));
      try {
        const res = await fetch(`/api/labs/${encodeURIComponent(form.dataset.lab ?? '')}/flag`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ flag }),
        });
        if (res.status === 429) {
          const body = (await res.json()) as { retryAfterSeconds?: number };
          say(t('flag.limited', { seconds: String(body.retryAfterSeconds ?? 60) }));
        } else if (!res.ok) {
          fail(res);
        } else if (((await res.json()) as { correct: boolean }).correct) {
          say(t('flag.correct'), true);
          for (const d of document.querySelectorAll<HTMLElement>('[data-flag-complete]')) d.hidden = false;
          document.dispatchEvent(new CustomEvent('hwdojo:flag-accepted'));
        } else {
          say(t('flag.wrong'));
          input?.focus(); // focus stays in the field after a wrong Flag
          input?.select();
        }
      } catch (problem) {
        fail(problem);
      } finally {
        button.removeAttribute('aria-disabled');
      }
    });
  }
}
