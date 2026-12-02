/** Loaded on the first error only (see error-reporting.ts). */
import { scrubEvent } from '@hwdojo/shared/scrub';
import * as Sentry from '@sentry/browser';

export function start(dsn: string): (error: unknown) => void {
  Sentry.init({
    dsn,
    environment: location.hostname === 'hwdojo.com' ? 'production' : 'staging',
    // Collect nothing about people; beforeSend scrubs whatever is left. No tracing, no replays,
    // no breadcrumbs (they would record clicks and typed text), no global handlers (ours report).
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
    defaultIntegrations: false,
    // httpContext adds the page URL and browser; scrubEvent cuts the query string off both URL and referrer.
    integrations: [Sentry.linkedErrorsIntegration(), Sentry.dedupeIntegration(), Sentry.httpContextIntegration()],
    tracesSampleRate: 0,
    beforeBreadcrumb: () => null,
    beforeSend: (event) => scrubEvent(event),
  });
  return (error) => Sentry.captureException(error);
}
