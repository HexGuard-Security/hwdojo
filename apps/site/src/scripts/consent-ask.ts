import { showFailure } from './failure.ts';
import { messages } from './session.ts';

/**
 * The one-time Campaigns question (spec #139, ticket #169), after the first sign-in: Yes, email me
 * or No thanks, never pre-chosen. Once answered (here or in Account settings) it never comes back.
 * A small card fixed at the bottom, so nothing on the page moves.
 */
const ANSWERED = 'hwdojo.consentAsked';

export async function askOnce(): Promise<void> {
  try {
    if (localStorage.getItem(ANSWERED)) return;
  } catch {
    // No storage: ask the server every time instead.
  }
  // Account already has the subscription switch. Never cover those controls with a second prompt.
  if (/^\/(account|sign-in|admin|unsubscribe)(\/|$)/.test(location.pathname) || /\/bench\/?$/.test(location.pathname)) return;
  const res = await fetch('/api/account/marketing', { credentials: 'same-origin' }).catch(() => null);
  if (!res?.ok) return;
  const status = (await res.json()) as { asked: boolean };
  const remember = () => {
    try {
      localStorage.setItem(ANSWERED, '1');
    } catch {
      // Remembering is a convenience only.
    }
  };
  if (status.asked) return remember();

  const s = messages<string>('consent-messages');
  const card = document.createElement('aside');
  card.className = 'consent-ask';
  card.setAttribute('aria-labelledby', 'consent-ask-h');
  const h = Object.assign(document.createElement('h2'), { id: 'consent-ask-h', textContent: s['consent.title'] ?? '' });
  const p = Object.assign(document.createElement('p'), { textContent: s['consent.text'] ?? '' });
  const row = document.createElement('div');
  row.className = 'row';
  // In the card from the start and empty, so a failure written into it later is read out.
  const problem = document.createElement('p');
  problem.setAttribute('role', 'status');
  const answer = (button: HTMLButtonElement, subscribed: boolean) => async () => {
    problem.replaceChildren();
    const focused = document.activeElement === button; // disabling it can drop focus to the page
    for (const b of row.querySelectorAll('button')) b.disabled = true;
    const r = await fetch('/api/account/marketing', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subscribed, method: 'question' }) }).catch(() => null);
    if (r?.ok || r?.status === 409) {
      remember();
      // Said once, in place of the buttons.
      const done = Object.assign(document.createElement('p'), { textContent: s[subscribed ? 'consent.thanksYes' : 'consent.thanksNo'] ?? '' });
      done.setAttribute('role', 'status');
      problem.remove();
      row.replaceWith(done);
      setTimeout(() => card.remove(), 4000);
      return;
    }
    for (const b of row.querySelectorAll('button')) b.disabled = false;
    // Never 'offline': that message says answers are kept, and this one isn't.
    showFailure(problem, r?.status === 401 ? 'session' : 'other');
    const now = document.activeElement;
    if (focused && (!now || now === document.body)) button.focus();
    // On a very short screen the card scrolls: bring the message, its last line, into view.
    card.scrollTop = card.scrollHeight;
  };
  const yes = Object.assign(document.createElement('button'), { type: 'button', className: 'button primary', textContent: s['consent.yes'] ?? 'Yes' });
  const no = Object.assign(document.createElement('button'), { type: 'button', className: 'button', textContent: s['consent.no'] ?? 'No' });
  yes.addEventListener('click', answer(yes, true));
  no.addEventListener('click', answer(no, false));
  row.append(yes, no);
  card.append(h, p, row, problem);
  // Keep the dashboard's progress and resume controls visible while the question is open.
  const cover = document.querySelector('[data-dashboard] .dojo-cover');
  if (cover) cover.after(card);
  else document.body.append(card);
}
