/**
 * Browser error reporting (#56). Every page carries only these few lines: Sentry itself is loaded
 * the first time an error happens, so pages that work never download it. Off unless the site was
 * built with PUBLIC_SENTRY_DSN. Reports are scrubbed (@hwdojo/shared/scrub) before they're sent.
 */
const dsn = import.meta.env.PUBLIC_SENTRY_DSN as string | undefined;

if (dsn) {
  let capture: Promise<(error: unknown) => void> | undefined;
  const report = (error: unknown) => {
    capture ??= import('./sentry-browser.ts').then((m) => m.start(dsn));
    capture.then((send) => send(error)).catch(() => {});
  };
  addEventListener('error', (e) => report(e.error ?? e.message));
  addEventListener('unhandledrejection', (e) => report(e.reason));
}
