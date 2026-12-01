import { type Clock, systemClock } from '@hwdojo/shared';
import type { AppDeps } from './app.ts';
import { createAuth } from './auth/auth.ts';
import { sendCodeGuard } from './auth/guard.ts';
import { cloudflareTurnstile, skipTurnstile, type TurnstileVerifier } from './auth/turnstile.ts';
import type { Config } from './config.ts';
import type { Database } from './db.ts';
import { createMailer, type Mailer } from './email/index.ts';

/** Wires the app's services from config. Tests pass their own mailer and Turnstile verifier. */
export async function createServices(
  config: Config,
  database: Database,
  overrides: { mailer?: Mailer; turnstile?: TurnstileVerifier; clock?: Clock } = {},
): Promise<Omit<AppDeps, 'staticDir'>> {
  const clock = overrides.clock ?? systemClock;
  const mailer = overrides.mailer ?? (await createMailer(config, database.db));
  const turnstile = overrides.turnstile ?? (config.turnstileSecret ? cloudflareTurnstile(config.turnstileSecret) : skipTurnstile);
  const auth = createAuth({ db: database.db, config, mailer, clock });

  const deps: Omit<AppDeps, 'staticDir'> = {
    database,
    clock,
    auth: { handler: (req) => auth.handler(req), guard: sendCodeGuard({ db: database.db, turnstile, clock }) },
  };
  if (config.appEnv !== 'production' && config.testSinkToken) {
    const { latestEmail } = await import('./email/sink.ts');
    deps.testSink = { token: config.testSinkToken, latest: (to, kind) => latestEmail(database.db, to, kind) };
  }
  return deps;
}
