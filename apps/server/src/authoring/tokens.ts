import { createHash, randomBytes } from 'node:crypto';
import type { Clock } from '@hwdojo/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { adminActions, agentTokens, users } from '../schema.ts';

/**
 * Agent credentials (spec #139, ticket #154). Each token has one scope: authoring, reading the
 * metrics totals, or the founder's support desk. A token is shown once when it's made and
 * only its hash is kept. Every token acts as the one Agent Account, so agents' work shows as
 * "Agent" in history, and that Account has no role: the token opens the authoring API only.
 */
export const AGENT_ID = 'agent';
export const AGENT_NAME = 'Agent';
/** A reserved, undeliverable address, so the Agent never receives mail. */
const AGENT_EMAIL = 'agent@agents.hwdojo.invalid';
const PREFIX = 'hwa_';
export const SCOPES = ['authoring', 'metrics', 'support'] as const;
export type Scope = (typeof SCOPES)[number];

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export class AgentTokens {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** The Agent Account its work is recorded under; made on first use. */
  async ensureAgent(): Promise<void> {
    const now = this.clock.now();
    await this.db.insert(users).values({ id: AGENT_ID, name: AGENT_NAME, email: AGENT_EMAIL, emailVerified: false, createdAt: now, updatedAt: now }).onConflictDoNothing();
  }

  /** Makes a token; the returned secret is the only copy. Recorded as an Admin action. */
  async create(name: string, reason: string, actorId: string | null, scope: Scope = 'authoring'): Promise<{ id: number; token: string }> {
    await this.ensureAgent();
    const token = `${PREFIX}${randomBytes(32).toString('base64url')}`;
    const now = this.clock.now();
    const [row] = await this.db.insert(agentTokens).values({ name: name.trim().slice(0, 80), tokenHash: hash(token), scope, reason, createdAt: now }).returning({ id: agentTokens.id });
    await this.db.insert(adminActions).values({ actorId, targetId: AGENT_ID, action: 'agent-token-create', details: { token: row!.id, name, scope }, reason, createdAt: now });
    return { id: row!.id, token };
  }

  /** The token's id and name if it's live and made for this scope; marks it used. */
  async verify(token: string, scope: Scope): Promise<{ id: number; name: string } | null> {
    if (!token.startsWith(PREFIX) || token.length > 200) return null;
    const [row] = await this.db
      .update(agentTokens)
      .set({ lastUsedAt: this.clock.now() })
      .where(and(eq(agentTokens.tokenHash, hash(token)), eq(agentTokens.scope, scope), isNull(agentTokens.revokedAt)))
      .returning({ id: agentTokens.id, name: agentTokens.name });
    return row ?? null;
  }

  async revoke(id: number, reason: string, actorId: string | null): Promise<boolean> {
    const now = this.clock.now();
    const done = await this.db.update(agentTokens).set({ revokedAt: now }).where(and(eq(agentTokens.id, id), isNull(agentTokens.revokedAt))).returning({ id: agentTokens.id });
    if (done.length) await this.db.insert(adminActions).values({ actorId, targetId: AGENT_ID, action: 'agent-token-revoke', details: { token: id }, reason, createdAt: now });
    return done.length > 0;
  }

  async list() {
    return this.db
      .select({ id: agentTokens.id, name: agentTokens.name, scope: agentTokens.scope, createdAt: agentTokens.createdAt, lastUsedAt: agentTokens.lastUsedAt, revokedAt: agentTokens.revokedAt })
      .from(agentTokens)
      .orderBy(desc(agentTokens.createdAt));
  }
}
