/**
 * Agent authoring tokens (#154), on the box, as the environment's user:
 *   sudo -u hwdojo-<env> env $(cat /etc/hwdojo/<env>.env | xargs) node apps/server/src/authoring/token-cli.ts create --name content-bot --reason "Drafts from the course plan"
 *   … token-cli.ts create --name operations --scope metrics --reason "Totals for HexGuard Operations"
 *   … token-cli.ts list
 *   … token-cli.ts revoke --id 3 --reason "No longer used"
 * A new token is printed once; only its hash is kept. Each action is in the audit log.
 */
import { parseArgs } from 'node:util';
import { systemClock } from '@hwdojo/shared';
import { loadConfig } from '../config.ts';
import { createDatabase } from '../db.ts';
import { AgentTokens, SCOPES, type Scope } from './tokens.ts';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, reason: { type: 'string' }, scope: { type: 'string', default: 'authoring' }, id: { type: 'string' } } });
const command = positionals[0];
const usage = () => {
  console.error('usage: token-cli.ts create --name <name> --reason <why> [--scope authoring|metrics|support] | list | revoke --id <n> --reason <why>');
  process.exit(2);
};
const reason = values.reason?.trim() ?? '';
if (command === 'create' && (!values.name?.trim() || reason.length < 3)) usage();
if (!(SCOPES as readonly string[]).includes(values.scope)) usage();
if (command === 'revoke' && (!Number(values.id) || reason.length < 3)) usage();
if (!['create', 'list', 'revoke'].includes(command ?? '')) usage();

const database = createDatabase(loadConfig().databaseUrl);
try {
  const tokens = new AgentTokens(database.db, systemClock);
  if (command === 'create') {
    const { id, token } = await tokens.create(values.name!, reason, null, values.scope as Scope);
    console.log(`Token ${id} for "${values.name}". Store it now; it isn't shown again:\n${token}`);
  } else if (command === 'revoke') {
    console.log((await tokens.revoke(Number(values.id), reason, null)) ? `Token ${values.id} revoked.` : `No live token ${values.id}.`);
  } else {
    for (const t of await tokens.list()) console.log(`${t.id}\t${t.name}\t${t.scope}\tcreated ${t.createdAt.toISOString()}\t${t.revokedAt ? `revoked ${t.revokedAt.toISOString()}` : `last used ${t.lastUsedAt?.toISOString() ?? 'never'}`}`);
  }
} finally {
  await database.close();
}
