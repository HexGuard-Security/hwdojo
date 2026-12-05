/**
 * The Campaign sender (#170), run every minute by a systemd timer: starts Campaigns whose time has
 * come and sends queued ones in batches of 100. Safe to run twice at once (rows are claimed with
 * SKIP LOCKED) and after a crash (each email has an idempotency key). Does nothing until the
 * marketing Resend account is set up (MARKETING_RESEND_API_KEY).
 */
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { suppressUndeliverable } from '../email/deliverability.ts';
import { createMarketingMailer } from '../email/index.ts';
import { recordEmails } from '../email/record.ts';
import { MarketingConsent } from '../marketing/consent.ts';
import { campaignStack } from '../marketing/campaigns.ts';
import { CampaignSender } from '../marketing/sender.ts';
import { loadManifest } from '../services.ts';

const config = loadConfig();
const database = createDatabase(config.databaseUrl);
try {
  const transport = await createMarketingMailer(config, database.db);
  if (!transport) {
    console.log(JSON.stringify({ msg: 'campaigns: marketing email not configured (MARKETING_RESEND_API_KEY)' }));
  } else {
    const manifest = loadManifest(config);
    const mailer = recordEmails(suppressUndeliverable(transport, database.db), database.db, systemClock);
    const consent = new MarketingConsent(database.db, systemClock, config.authSecret);
    const { sender } = campaignStack(database.db, systemClock, { mailer, consent, baseUrl: config.baseUrl, address: manifest.sellerAddress ?? 'hwdojo', ...config.campaigns }, CampaignSender);
    const result = await sender.run();
    if (result.started + result.sent + result.skipped + result.failed > 0) console.log(JSON.stringify({ msg: 'campaigns', ...result }));
    if (result.failed > 0) process.exitCode = 1;
  }
} catch (error) {
  console.error(JSON.stringify({ msg: 'campaigns crashed', error: String(error) }));
  process.exitCode = 1;
} finally {
  await database.close();
}
