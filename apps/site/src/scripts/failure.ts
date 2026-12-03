import { messages } from './session.ts';

/**
 * Failed submissions (spec #95): one message next to the control, never a dialog, and the
 * Learner's input stays where it is.
 *   offline: the request never reached us;
 *   session: the server answered 401, so the Learner signs in again and comes back here;
 *   other:   anything else that went wrong.
 */
export type Failure = 'offline' | 'session' | 'other';
type Key = 'failure.offline' | 'failure.session' | 'failure.signIn' | 'failure.other';

/** A non-2xx answer, carrying its status. */
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** What kind of failure a thrown error or a failed response is. */
export function failureOf(problem: unknown, online = navigator.onLine): Failure {
  const status = problem instanceof Response ? problem.status : problem instanceof HttpError ? problem.status : null;
  if (status === 401) return 'session';
  if (status !== null) return 'other';
  // fetch rejects (TypeError) only when the request didn't get an answer at all.
  return problem instanceof TypeError || !online ? 'offline' : 'other';
}

/** The sign-in link back to this very page. */
export const signInAgainHref = (loc: Pick<Location, 'pathname' | 'search' | 'hash'> = location) =>
  `/sign-in?next=${encodeURIComponent(`${loc.pathname}${loc.search}${loc.hash}`)}`;

/** Writes the failure into `el` (the status line next to the control). */
export function showFailure(el: HTMLElement | null, failure: Failure): void {
  if (!el) return;
  const t = messages<Key>('failure-messages');
  el.dataset.failure = failure;
  if (failure === 'session') {
    const link = Object.assign(document.createElement('a'), { href: signInAgainHref(), textContent: t['failure.signIn'] });
    el.replaceChildren(`${t['failure.session']} `, link);
  } else {
    el.textContent = t[failure === 'offline' ? 'failure.offline' : 'failure.other'];
  }
}
