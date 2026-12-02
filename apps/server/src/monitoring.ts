/**
 * Error reporting (#56): Sentry for the server, with personal data scrubbed
 * (@hwdojo/shared/scrub) and no performance tracing. Off unless SENTRY_DSN is set.
 */
import { scrubEvent } from '@hwdojo/shared/scrub';

/** The origin browsers send reports to, for the Content Security Policy (e.g. https://o1.ingest.de.sentry.io). */
export function ingestOrigin(dsn: string): string {
  return new URL(dsn).origin;
}

export type ReportError = (error: unknown, where: { method: string; path: string }) => void;

/** Starts Sentry for this server process and returns the reporter the app uses. */
export async function sentryReporter(opts: { dsn: string; environment: string; release?: string }): Promise<ReportError> {
  const Sentry = await import('@sentry/node');
  Sentry.init({
    dsn: opts.dsn,
    environment: opts.environment,
    ...(opts.release ? { release: opts.release } : {}),
    // Collect nothing about people: no user fields, cookies, bodies, query strings or variable values,
    // and only harmless request headers. beforeSend scrubs whatever is left.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent', 'content-type', 'referer'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
    },
    tracesSampleRate: 0,
    // Errors only: no HTTP or database instrumentation.
    defaultIntegrations: false,
    integrations: [Sentry.onUncaughtExceptionIntegration(), Sentry.onUnhandledRejectionIntegration(), Sentry.linkedErrorsIntegration(), Sentry.contextLinesIntegration()],
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: () => null,
  });
  return (error, where) => {
    Sentry.withScope((scope) => {
      scope.setTag('method', where.method);
      scope.setTag('route', where.path);
      Sentry.captureException(error);
    });
  };
}
