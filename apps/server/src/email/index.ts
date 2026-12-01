import type { Config } from '../config.ts';
import type { Db } from '../db.ts';
import type { Mailer } from './mailer.ts';
import { resendMailer } from './resend.ts';

export * from './mailer.ts';

/** Picks the transport for this environment. The sink is loaded only when it can be used. */
export async function createMailer(config: Config, db: Db): Promise<Mailer> {
  const { transport, resendApiKey, stagingAllowlist } = config.mail;
  if (transport === 'resend') return resendMailer(resendApiKey ?? '');
  const { sinkMailer } = await import('./sink.ts');
  if (transport === 'sink') return sinkMailer(db);
  return (await import('./staging.ts')).stagingMailer(resendMailer(resendApiKey ?? ''), sinkMailer(db), stagingAllowlist);
}
