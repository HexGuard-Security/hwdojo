/**
 * Sends the 30-day notice of a material change to a policy, to every Account.
 *   node apps/server/src/legal/send-notice.ts --page terms --effective 2027-01-15 --summary "…"          (dry run: counts only)
 *   node apps/server/src/legal/send-notice.ts --page terms --effective 2027-01-15 --summary "…" --send   (sends)
 * The new version must already be in content/legal/<page>/<effective>.md and deployed, so its link works.
 */
import { parseArgs } from 'node:util';
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { suppressUndeliverable } from '../email/deliverability.ts';
import { createMailer } from '../email/index.ts';
import { sendLegalNotice } from './notice.ts';

const POLICIES = { terms: 'Terms of Service', privacy: 'Privacy Policy', refunds: 'Refund Policy' } as const;
const { values } = parseArgs({ options: { page: { type: 'string' }, effective: { type: 'string' }, summary: { type: 'string' }, send: { type: 'boolean' } } });
const page = values.page as keyof typeof POLICIES;
if (!(page in POLICIES) || !values.effective || !values.summary) {
  console.error('usage: send-notice.ts --page terms|privacy|refunds --effective YYYY-MM-DD --summary "what changes" [--send]');
  process.exit(2);
}
const config = loadConfig();
const database = createDatabase(config.databaseUrl);
try {
  const result = await sendLegalNotice({
    db: database.db,
    mailer: suppressUndeliverable(await createMailer(config, database.db), database.db),
    clock: systemClock,
    policy: POLICIES[page],
    effective: values.effective,
    summary: values.summary,
    url: `${config.baseUrl}/legal/${page}/${values.effective}`,
    send: values.send === true,
  });
  if ('error' in result) {
    console.error(result.error);
    process.exitCode = 1;
  } else {
    console.log(values.send ? `sent ${result.sent} of ${result.recipients} (failed: ${result.failed})` : `dry run: would send to ${result.recipients} Accounts (add --send)`);
    if (result.failed > 0) process.exitCode = 1;
  }
} finally {
  await database.close();
}
