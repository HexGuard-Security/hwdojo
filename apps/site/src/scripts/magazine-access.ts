import { lookupSession, sessionState, type SessionState } from './session.ts';

const actions = document.querySelector<HTMLElement>('[data-issue-actions]')!;
const file = actions.dataset.file!;
const signIn = actions.querySelector<HTMLAnchorElement>('[data-guest]')!;
const read = actions.querySelector<HTMLAnchorElement>('[data-issue-read]')!;
const stories = document.querySelectorAll<HTMLAnchorElement>('a[data-story]');
const status = document.querySelector<HTMLElement>('[data-magazine-status]')!;
const retry = document.querySelector<HTMLButtonElement>('[data-check-issue]')!;
let request = 0;

function access(state: 'guest' | 'member' | 'failed' | 'unavailable') {
  const member = state === 'member';
  signIn.hidden = state !== 'guest';
  for (const el of actions.querySelectorAll<HTMLElement>('[data-member]')) el.hidden = !member;
  for (const link of stories) {
    if (member) {
      link.href = file;
      link.dataset.issueRead = link.dataset.story;
    } else {
      delete link.dataset.issueRead;
      if (state === 'guest') link.href = link.dataset.guestUrl!;
      else link.removeAttribute('href');
    }
    link.querySelector<HTMLElement>('[data-action-label]')!.textContent =
      member ? link.dataset.memberLabel! : state === 'guest' ? link.dataset.guestLabel! : '';
  }
  retry.hidden = state !== 'failed' && state !== 'unavailable';
  status.textContent = status.dataset[state] ?? '';
}

async function check(session: Promise<SessionState>) {
  const id = ++request;
  const state = await session;
  if (id !== request) return;
  if (state.kind === 'unknown') return access('failed');
  if (state.kind !== 'signed-in') return window.dispatchEvent(new Event('magazine:signout'));
  // Verify the protected file is available without downloading it on a page visit.
  try {
    const response = await fetch(file, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
    if (id !== request) return;
    if (response.status === 401 || response.status === 403) return window.dispatchEvent(new Event('magazine:signout'));
    if (!response.ok || response.headers.get('content-type') !== 'application/pdf') return access('unavailable');
    access('member');
    // Honour the page picked before sign-in, once per return to the issue.
    const url = new URL(location.href);
    const page = url.searchParams.get('page');
    const destination = page === '1' ? read : Array.from(stories).find((link) => link.dataset.story === page);
    if (destination) {
      url.searchParams.delete('page');
      history.replaceState(history.state, '', url);
      destination.click();
    }
  } catch {
    if (id === request) access('failed');
  }
}

retry.addEventListener('click', () => void check(lookupSession()));
window.addEventListener('magazine:signout', () => {
  ++request;
  access('guest');
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) void check(lookupSession());
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void check(lookupSession());
});
void check(sessionState());
