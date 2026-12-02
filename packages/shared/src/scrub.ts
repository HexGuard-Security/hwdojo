/**
 * Removes personal data from error reports before they leave the server or the browser (#56):
 * no user, no email addresses, no request bodies, cookies or query strings, harmless headers only.
 */

/** The parts of a Sentry event this code touches (structurally compatible with Sentry's Event). */
export interface ReportEvent {
  message?: string;
  user?: unknown;
  request?: { url?: string; data?: unknown; cookies?: unknown; query_string?: unknown; headers?: Record<string, string>; env?: unknown };
  exception?: { values?: { value?: string }[] };
  breadcrumbs?: { message?: string; data?: unknown }[];
  extra?: unknown;
}

const EMAIL = /[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[A-Za-z]{2,}/g;
const KEPT_HEADERS = new Set(['user-agent', 'content-type', 'referer']);

/** Replaces email addresses in a string with "[email]". */
export function scrubText(text: string): string {
  return text.replace(EMAIL, '[email]');
}

/** Removes personal data from an event before it leaves the server or browser. */
export function scrubEvent<E extends ReportEvent>(event: E): E {
  delete event.user;
  delete event.extra;
  if (event.message) event.message = scrubText(event.message);
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    delete event.request.env;
    if (event.request.url) event.request.url = event.request.url.split('?')[0]!;
    if (event.request.headers) {
      event.request.headers = Object.fromEntries(
        Object.entries(event.request.headers)
          .filter(([k]) => KEPT_HEADERS.has(k.toLowerCase()))
          .map(([k, v]) => [k, k.toLowerCase() === 'referer' ? v.split('?')[0]! : v]),
      );
    }
  }
  for (const v of event.exception?.values ?? []) if (v.value) v.value = scrubText(v.value);
  for (const b of event.breadcrumbs ?? []) {
    if (b.message) b.message = scrubText(b.message);
    delete b.data;
  }
  return event;
}
