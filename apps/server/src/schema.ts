import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Small key/value table for facts about the deployment itself.
 * It exists so the migration pipeline is exercised from the first commit.
 */
export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
