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

/**
 * The Campaigns transport (#170): the second Resend account, from news.hwdojo.com. The sink in
 * test, and on staging only allowlisted and test addresses, like transactional mail. Null when the
 * marketing account isn't set up yet: nothing is sent.
 */
export async function createMarketingMailer(config: Config, db: Db): Promise<Mailer | null> {
  const { transport, stagingAllowlist } = config.mail;
  const { sinkMailer } = await import('./sink.ts');
  if (transport === 'sink') return sinkMailer(db);
  if (!config.marketing) return null;
  const { NEWS_FROM } = await import('../marketing/sender.ts');
  const real = resendMailer(config.marketing.resendApiKey, NEWS_FROM);
  if (transport === 'resend') return real;
  return (await import('./staging.ts')).stagingMailer(real, sinkMailer(db), stagingAllowlist);
}
