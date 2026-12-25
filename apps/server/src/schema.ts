import { sql } from 'drizzle-orm';
import { type AnyPgColumn, bigint, boolean, check, customType, date, doublePrecision, index, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

/**
 * Small key/value table for facts about the deployment itself.
 */
export const appMeta = pgTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ---- Accounts (Better Auth: user, session, account, verification; plural table names) ----

/** An Account. Better Auth calls it "user"; the domain term is Account. */
export const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** The Learner's full name as it should appear on a certificate; the display name stays informal. */
  fullName: text('full_name'),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  // admin plugin
  role: text('role'),
  banned: boolean('banned').default(false),
  banReason: text('ban_reason'),
  banExpires: timestamp('ban_expires', { withTimezone: true }),
  // hwdojo
  /** Set when mail to this address hard-bounced or was reported as spam (the email ticket wires the webhook). */
  emailUndeliverable: boolean('email_undeliverable').notNull().default(false),
  /** The one email opt-out: Pass-expiry reminders. On by default; everything else is transactional. */
  passReminders: boolean('pass_reminders').notNull().default(true),
  termsVersion: text('terms_version'),
  termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }),
  /** Campaigns stop to this address after a hard bounce (#170), until it's confirmed again (a sign-in code). */
  marketingBouncedAt: timestamp('marketing_bounced_at', { withTimezone: true }),
  /** Product news and new Labs (Campaigns, #169): off until the Learner says yes. */
  marketingConsent: boolean('marketing_consent').notNull().default(false),
  /** An Editor's or Admin's public name on Articles they write (#155); bylines never show an email. */
  authorName: text('author_name'),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // Not stored: hooks blank these (minimal Account data).
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    impersonatedBy: text('impersonated_by'),
    /** Signed in, but the authenticator code (two-step sign-in) isn't entered yet: not signed in until it is. */
    mfaPending: boolean('mfa_pending').notNull().default(false),
  },
  (t) => [index('sessions_user_id_idx').on(t.userId)],
);

/**
 * A Member of HW101 (hw101.me, plan 2): an Account that joined the community by choosing a handle
 * and accepting HW101's Code of Conduct. Joining never touches HWDOJO's Terms or marketing consent.
 * Leaving HW101 deletes the row and keeps the Account; deleting the Account deletes it too.
 */
export const communityMembers = pgTable('community_members', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** Lowercase, 3–24 of a-z 0-9 _ - (community/handle.ts). */
  handle: text('handle').notNull().unique(),
  displayName: text('display_name').notNull(),
  bio: text('bio').notNull().default(''),
  /** Up to 4 https links. */
  links: jsonb('links').$type<string[]>().notNull().default([]),
  /** The Code of Conduct accepted on joining (its date), and when. */
  cocVersion: text('coc_version').notNull(),
  cocAcceptedAt: timestamp('coc_accepted_at', { withTimezone: true }).notNull(),
  /** When the Member confirmed they are 18 or over. */
  adultConfirmedAt: timestamp('adult_confirmed_at', { withTimezone: true }).notNull(),
  joinedAt: timestamp('joined_at', { withTimezone: true }).notNull(),
  /** Emails about replies in threads they posted in: on until turned off (plan 3b). */
  notifyReplies: boolean('notify_replies').notNull().default(true),
  /** The weekly forum digest: off until turned on (plan 3b). */
  digest: boolean('digest').notNull().default(false),
});

/** Postgres full-text search vectors (the HW101 forum's search). */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' });

/**
 * HW101 forum threads (plan 3a). The category is one of community/categories.ts. The author is set to
 * null when they leave HW101 or delete their Account: the thread stays, as "deleted member".
 */
export const forumThreads = pgTable(
  'forum_threads',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    category: text('category').notNull(),
    title: text('title').notNull(),
    slug: text('slug').notNull(),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    lastPostAt: timestamp('last_post_at', { withTimezone: true }).notNull(),
    /** Replies, not counting the opening post. */
    replyCount: bigint('reply_count', { mode: 'number' }).notNull().default(0),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lockedBy: text('locked_by').references(() => users.id, { onDelete: 'set null' }),
    search: tsvector('search').generatedAlwaysAs(sql`to_tsvector('english', title)`),
  },
  (t) => [
    index('forum_threads_category_idx').on(t.category, t.lastPostAt),
    index('forum_threads_last_post_idx').on(t.lastPostAt),
    index('forum_threads_author_idx').on(t.authorId),
    index('forum_threads_search_idx').using('gin', t.search),
  ],
);

/**
 * HW101 forum posts: the Markdown as written and the HTML rendered from it through the allow-list
 * (community/markdown.ts). Deleted by the author, hidden by a Moderator, or emptied when the author
 * leaves: the row stays, so the thread reads in order.
 */
export const forumPosts = pgTable(
  'forum_posts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    threadId: bigint('thread_id', { mode: 'number' })
      .notNull()
      .references(() => forumThreads.id, { onDelete: 'cascade' }),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    isOpener: boolean('is_opener').notNull().default(false),
    body: text('body').notNull(),
    bodyHtml: text('body_html').notNull(),
    linkCount: bigint('link_count', { mode: 'number' }).notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    hiddenBy: text('hidden_by').references(() => users.id, { onDelete: 'set null' }),
    search: tsvector('search').generatedAlwaysAs(sql`to_tsvector('english', body)`),
  },
  (t) => [
    index('forum_posts_thread_idx').on(t.threadId, t.createdAt),
    index('forum_posts_author_idx').on(t.authorId, t.createdAt),
    index('forum_posts_search_idx').using('gin', t.search),
  ],
);

/** A Member's report of a post, for the Moderators' queue. */
export const forumReports = pgTable(
  'forum_reports',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    postId: bigint('post_id', { mode: 'number' })
      .notNull()
      .references(() => forumPosts.id, { onDelete: 'cascade' }),
    reporterId: text('reporter_id').references(() => users.id, { onDelete: 'set null' }),
    /** spam, abuse, off-topic, unsafe or other. */
    reason: text('reason').notNull(),
    note: text('note').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: text('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    /** hidden or dismissed. */
    outcome: text('outcome'),
  },
  (t) => [index('forum_reports_open_idx').on(t.resolvedAt, t.createdAt), index('forum_reports_post_idx').on(t.postId)],
);

/** Every Moderator action on the forum: who, when, why and what. Never edited (the same rule as Admin actions). */
export const communityActions = pgTable(
  'community_actions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
    targetUserId: text('target_user_id').references(() => users.id, { onDelete: 'set null' }),
    postId: bigint('post_id', { mode: 'number' }),
    threadId: bigint('thread_id', { mode: 'number' }),
    /** hide, unhide, lock, unlock, move, suspend, unsuspend or dismiss-report. */
    action: text('action').notNull(),
    reason: text('reason').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('community_actions_created_idx').on(t.createdAt), index('community_actions_target_idx').on(t.targetUserId)],
);

/** A Member suspended from the forum: no posting or reporting until `until` (null: until lifted). HWDOJO is unaffected. */
export const communitySuspensions = pgTable('community_suspensions', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  until: timestamp('until', { withTimezone: true }),
  reason: text('reason').notNull(),
  actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

/**
 * Two-step sign-in (an authenticator app, TOTP): one row per Account that has started setting it up.
 * Secrets are encrypted with a key derived from the auth secret; backup codes are stored hashed.
 */
export const userMfa = pgTable('user_mfa', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  /** The secret in use, once turned on (AES-256-GCM: iv.tag.ciphertext, base64url). */
  secret: text('secret'),
  /** A secret being set up, until its first code is entered. */
  pendingSecret: text('pending_secret'),
  enabledAt: timestamp('enabled_at', { withTimezone: true }),
  /** SHA-256 of each unused backup code. */
  backupCodes: jsonb('backup_codes').$type<string[]>().notNull().default([]),
  /** The last time step a code was accepted for: a code works once. */
  lastStep: bigint('last_step', { mode: 'number' }).notNull().default(0),
  failedAttempts: bigint('failed_attempts', { mode: 'number' }).notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: updatedAt(),
});

/** A sign-in method linked to an Account (Google, GitHub, or the email code). */
export const accounts = pgTable(
  'accounts',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('accounts_user_id_idx').on(t.userId)],
);

export const verifications = pgTable(
  'verifications',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
);

/** Sign-in code requests per email address, for the per-email limit. Pruned as they age out. */
export const emailCodeRequests = pgTable(
  'email_code_requests',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    email: text('email').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('email_code_requests_email_idx').on(t.email, t.requestedAt)],
);

// ---- Email ----

/** Test mail sink: outside production, mail to the test domain lands here instead of Resend. */
export const emailOutbox = pgTable(
  'email_outbox',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    to: text('to').notNull(),
    subject: text('subject').notNull(),
    text: text('text').notNull(),
    html: text('html').notNull(),
    kind: text('kind').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('email_outbox_to_idx').on(t.to)],
);

// ---- Learning ----

/**
 * Progress per Learner per Item. "Not started" is the absence of a row.
 * Module and Path completion are derived, never stored. Completion is never revoked.
 * A Lesson is keyed by its Path and slug; a Lab (later) by its slug with path ''.
 */
export const itemProgress = pgTable(
  'item_progress',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    path: text('path').notNull(),
    item: text('item').notNull(),
    state: text('state').notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.kind, t.path, t.item] }),
    check('item_progress_kind', sql`${t.kind} in ('lesson', 'lab')`),
    check('item_progress_state', sql`${t.state} in ('in_progress', 'complete')`),
  ],
);

/** A Learner's latest answer to each Checkpoint question, keyed by the question's stable id. */
export const checkpointAnswers = pgTable(
  'checkpoint_answers',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    lesson: text('lesson').notNull(),
    questionId: text('question_id').notNull(),
    /** Wrapped as { value } so a bare string is always stored as a JSON string, never coerced. */
    answer: jsonb('answer').$type<{ value: string | string[] }>().notNull(),
    correct: boolean('correct').notNull(),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.path, t.lesson, t.questionId] })],
);

/**
 * Steps a Learner has met in a Lab. Reported by the browser and stored unverified:
 * a convenience record, never proof (ADR 0008). Kept across Bench resets and visits.
 */
export const stepProgress = pgTable(
  'step_progress',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lab: text('lab').notNull(),
    step: text('step').notNull(),
    metAt: timestamp('met_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lab, t.step] })],
);

// ---- Flags (ADR 0003) ----

/** One row per submission: who, which Lab, when and the outcome (rate limits, admin history). The submitted text is never stored. */
export const flagAttempts = pgTable(
  'flag_attempts',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lab: text('lab').notNull(),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull(),
    /** 'correct', 'wrong' or 'sharing' (another Account's valid Flag). Null on rows from before it was recorded. */
    outcome: text('outcome'),
  },
  (t) => [index('flag_attempts_user_time_idx').on(t.userId, t.attemptedAt)],
);

/** Who has opened which Lab's Bench. Sharing checks only compare against these Accounts. */
export const benchOpens = pgTable(
  'bench_opens',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lab: text('lab').notNull(),
    firstOpenedAt: timestamp('first_opened_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.lab] }), index('bench_opens_lab_idx').on(t.lab)],
);

/**
 * A valid Flag submitted by an Account it doesn't belong to. Deleted with the
 * submitter; anonymised (source cleared) when the source Account is deleted.
 */
export const sharingEvents = pgTable(
  'sharing_events',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    submitterId: text('submitter_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    sourceId: text('source_id').references(() => users.id, { onDelete: 'set null' }),
    lab: text('lab').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('sharing_events_created_idx').on(t.createdAt)],
);

// ---- Passes and payments (ADR 0004) ----

/**
 * A Purchase of a Pass through a provider. Kept (anonymised: user_id cleared)
 * when the Account is deleted, as payment records must be.
 */
export const purchases = pgTable(
  'purchases',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    plan: text('plan').notNull(),
    months: bigint('months', { mode: 'number' }).notNull(),
    currency: text('currency').notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    provider: text('provider').notNull(),
    providerRef: text('provider_ref'),
    status: text('status').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
  },
  (t) => [
    index('purchases_user_idx').on(t.userId),
    index('purchases_provider_ref_idx').on(t.provider, t.providerRef),
    check('purchases_status', sql`${t.status} in ('pending', 'paid', 'refunded')`),
    check('purchases_currency', sql`${t.currency} in ('INR', 'USD')`),
  ],
);

/**
 * A block of Pass time from a Purchase or a Grant. Blocks stack in the order they
 * were acquired; the Pass end date is always derived from the active ones.
 * Cancelling (a Refund, or revoking a Grant) sets cancelled_at; nothing is deleted.
 */
export const passEntries = pgTable(
  'pass_entries',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    source: text('source').notNull(),
    purchaseId: text('purchase_id').references(() => purchases.id),
    months: bigint('months', { mode: 'number' }).notNull().default(0),
    days: bigint('days', { mode: 'number' }).notNull().default(0),
    acquiredAt: timestamp('acquired_at', { withTimezone: true }).notNull(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
  },
  (t) => [index('pass_entries_user_idx').on(t.userId), check('pass_entries_source', sql`${t.source} in ('purchase', 'grant')`)],
);

/** Provider webhook events already processed: webhooks are idempotent by event id. */
export const webhookEvents = pgTable(
  'webhook_events',
  {
    provider: text('provider').notNull(),
    eventId: text('event_id').notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.eventId] })],
);

// ---- Admin ----

/**
 * Append-only audit log of Admin actions: who, on whom, what changed, when and why.
 * A trigger (in the migration) refuses every UPDATE and DELETE except the foreign
 * keys clearing actor/target when an Account is deleted, which anonymises the entry.
 */
export const adminActions = pgTable(
  'admin_actions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    actorId: text('actor_id').references(() => users.id, { onDelete: 'set null' }),
    targetId: text('target_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    details: jsonb('details').$type<Record<string, unknown>>().notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('admin_actions_target_idx').on(t.targetId), index('admin_actions_created_idx').on(t.createdAt)],
);

/**
 * Contact-form messages. Forwarded to support@ when received; kept 12 months
 * (deleted by the retention job), then gone. No inbox in /admin.
 */
export const contactMessages = pgTable(
  'contact_messages',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    email: text('email').notNull(),
    topic: text('topic').notNull(),
    message: text('message').notNull(),
    /** The signed-in Account that sent it, if any. */
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    /** Support (#163): new, replied or closed. */
    state: text('state').notNull().default('new'),
    /** The last message or reply in the conversation: it's deleted 12 months after this. */
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    /** Which site it came through: 'hwdojo' (the contact form) or 'hw101' (Invite HW101, ADR 0009). */
    site: text('site').notNull().default('hwdojo'),
  },
  (t) => [index('contact_messages_email_created_idx').on(t.email, t.createdAt), index('contact_messages_created_idx').on(t.createdAt)],
);

/** The rest of a Support conversation (#163): what an Admin sent, and the sender's answers by email. */
export const supportReplies = pgTable(
  'support_replies',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    messageId: bigint('message_id', { mode: 'number' })
      .notNull()
      .references(() => contactMessages.id, { onDelete: 'cascade' }),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    /** An answer that came in by email. `sender` is its address, `providerId` Resend's id for it. */
    inbound: boolean('inbound').notNull().default(false),
    sender: text('sender'),
    providerId: text('provider_id'),
  },
  (t) => [index('support_replies_message_idx').on(t.messageId)],
);

/**
 * The email record (spec #139, ticket #166): every transactional email sent, by recipient
 * Account, kind, subject (with any code blanked out) and delivery result from the Resend webhook.
 * Never the body. Kept 90 days.
 */
export const emailLog = pgTable(
  'email_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    /** Resend's id for the email, which its webhook events carry. */
    providerId: text('provider_id').unique(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    subject: text('subject').notNull(),
    /** sent, delivered, bounced, complained, suppressed, dropped or failed. */
    status: text('status').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('email_log_user_idx').on(t.userId, t.sentAt), index('email_log_sent_idx').on(t.sentAt), index('email_log_status_idx').on(t.status)],
);

/**
 * Consent history (spec #139, ticket #169): every change to marketing consent, never edited (a
 * trigger refuses updates), in the data export, and deleted with the Account.
 */
export const consentHistory = pgTable(
  'consent_history',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    granted: boolean('granted').notNull(),
    /** settings, question, unsubscribe-link, resubscribe-link, complaint or bounce. */
    method: text('method').notNull(),
    /** Which wording the Learner saw (a dated version). */
    wording: text('wording').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('consent_history_user_idx').on(t.userId, t.createdAt)],
);

/**
 * Campaigns (spec #139, tickets #170 and #171): product news and new Labs, to opted-in Accounts.
 * draft → scheduled → sending → sent, or stopped / cancelled.
 */
export const campaigns = pgTable('campaigns', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  subject: text('subject').notNull(),
  preview: text('preview').notNull().default(''),
  /** The body as the block editor writes it (email-safe Markdown). */
  body: text('body').notNull().default(''),
  /** Who gets it: everyone opted in, or a fixed group (#171). */
  audience: jsonb('audience').$type<Record<string, unknown>>().notNull().default({ kind: 'everyone' }),
  state: text('state').notNull().default('draft'),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * The send queue (#170): one row per Account per Campaign, so nobody gets a Campaign twice. Rows
 * are claimed before sending and sent with an idempotency key, so a restart resumes without
 * duplicates.
 */
export const campaignSends = pgTable(
  'campaign_sends',
  {
    campaignId: bigint('campaign_id', { mode: 'number' })
      .notNull()
      .references(() => campaigns.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** queued, claimed, sent, skipped (unsubscribed or bounced meanwhile, or the send stopped) or failed. */
    status: text('status').notNull(),
    providerId: text('provider_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.campaignId, t.userId] }), index('campaign_sends_status_idx').on(t.campaignId, t.status)],
);

// ---- Metrics (aggregates only: no Account id, IP, user agent or identifier) ----

/** Page views per day, counted server-side as each HTML response is served. '' means none/unknown. */
export const pageViewsDaily = pgTable(
  'page_views_daily',
  {
    day: date('day', { mode: 'string' }).notNull(),
    path: text('path').notNull(),
    referrerHost: text('referrer_host').notNull(),
    utmSource: text('utm_source').notNull(),
    country: text('country').notNull(),
    device: text('device').notNull(),
    views: bigint('views', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ name: 'page_views_daily_pk', columns: [t.day, t.path, t.referrerHost, t.utmSource, t.country, t.device] })],
);

/** Other daily counters with no Account id: Bench opens per Lab, Pass offer views per place. */
export const dailyCounters = pgTable(
  'daily_counters',
  {
    day: date('day', { mode: 'string' }).notNull(),
    metric: text('metric').notNull(),
    key: text('key').notNull(),
    count: bigint('count', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.metric, t.key] })],
);

/**
 * Pass-expiry reminders already sent: one row per Account, Pass end date and
 * kind, so a reminder goes once per end date however often the job runs. A new
 * end date (more Pass time) gets its own reminders.
 */
export const passRemindersSent = pgTable(
  'pass_reminders_sent',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    kind: text('kind').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.endsAt, t.kind] })],
);

// ---- Content (ADR 0009; spec #139, ticket #142) ----

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * A Path or a Lesson. Its words live in Revisions: the current Published one (what live pages
 * show) and at most one working one (being edited). Fixture items exist only in staging and
 * test databases, never production.
 */
export const contentItems = pgTable(
  'content_items',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').notNull(),
    /** A Lesson's Path; empty for a Path. */
    pathSlug: text('path_slug').notNull().default(''),
    slug: text('slug').notNull(),
    state: text('state').notNull(),
    fixture: boolean('fixture').notNull().default(false),
    /** A Path's place in the catalogue (within its Level); null when it isn't listed. */
    position: bigint('position', { mode: 'number' }),
    publishedRevisionId: bigint('published_revision_id', { mode: 'number' }).references((): AnyPgColumn => contentRevisions.id),
    /** Why the last Publish failed (cleared by the next Publish); shown as "Publish failed". */
    publishError: text('publish_error'),
    /** Who created it in the admin (Editors may delete only their own never-published Drafts); null for imported items. */
    createdBy: text('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    workingRevisionId: bigint('working_revision_id', { mode: 'number' }).references((): AnyPgColumn => contentRevisions.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('content_items_kind_path_slug_idx').on(t.kind, t.pathSlug, t.slug),
    check('content_items_kind', sql`${t.kind} in ('path', 'lesson', 'article', 'term', 'lab', 'setting')`),
    check('content_items_state', sql`${t.state} in ('draft', 'published', 'retired')`),
  ],
);

/**
 * One state of an item's content. `fields` are its frontmatter (title, summary, …, without the
 * status, which is the item's state), `body` its Markdown, `checkpoint` a Lesson's Checkpoint
 * (YAML, server-only answers included), `media` its files by name → content hash.
 */
export const contentRevisions = pgTable(
  'content_revisions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => contentItems.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    fields: jsonb('fields').notNull(),
    body: text('body').notNull(),
    checkpoint: text('checkpoint'),
    media: jsonb('media').$type<Record<string, string>>().notNull().default({}),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    /** The date live pages show as "updated". */
    contentUpdatedAt: timestamp('content_updated_at', { withTimezone: true }),
    createdAt: createdAt(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    /** When a Restore replaced these unpublished changes (#149): kept 90 days as "Discarded draft". */
    discardedAt: timestamp('discarded_at', { withTimezone: true }),
    /** Publish at… (#150): when this working Revision publishes by itself; cleared when it runs or is cancelled. */
    publishAt: timestamp('publish_at', { withTimezone: true }),
    /** Who scheduled it: the scheduled Publish is theirs. */
    scheduledBy: text('scheduled_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    /** The Publish dialog's "What changed" note and the Draft Lessons ticked to go with a Path. */
    scheduledNote: text('scheduled_note'),
    scheduledWith: jsonb('scheduled_with').$type<number[]>(),
    /** Ask for review (#151): when and by whom these unpublished changes were put to Reviewers. Ends with the Revision's Publish. */
    reviewAskedAt: timestamp('review_asked_at', { withTimezone: true }),
    reviewAskedBy: text('review_asked_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
  },
  (t) => [index('content_revisions_item_idx').on(t.itemId), check('content_revisions_status', sql`${t.status} in ('working', 'published', 'discarded')`)],
);

/**
 * The site's own pages' search fields (spec #139, ticket #157): the landing page, /paths, /labs and
 * Pricing. Edited in the admin's Search & links section; a content Release puts them live.
 */
export const sitePages = pgTable(
  'site_pages',
  {
    page: text('page').primaryKey(),
    searchTitle: text('search_title'),
    searchDescription: text('search_description'),
    updatedBy: text('updated_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    updatedAt: updatedAt(),
  },
  (t) => [check('site_pages_page', sql`${t.page} in ('home', 'paths', 'labs', 'pricing')`)],
);

/**
 * Redirects (spec #139, ticket #158): renamed addresses, answered with 301s. Imported once from
 * content/redirects.yaml, made by slug changes, or added by an Admin with a reason. Each points
 * straight at its final, live address (chains are collapsed as they're made).
 */
export const redirects = pgTable(
  'redirects',
  {
    from: text('from_path').primaryKey(),
    to: text('to_path').notNull(),
    kind: text('kind').notNull(),
    reason: text('reason'),
    createdBy: text('created_by').references((): AnyPgColumn => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('redirects_to_idx').on(t.to), check('redirects_kind', sql`${t.kind} in ('imported', 'slug', 'manual')`)],
);

/**
 * External links in Published content that failed the weekly check (spec #139, ticket #159).
 * Only failures are kept: a link that works again, or is gone from the page, leaves the list.
 */
export const brokenLinks = pgTable(
  'broken_links',
  {
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => contentItems.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    /** What went wrong, in a sentence ("404 Not Found", "timed out after 15 s"). */
    error: text('error').notNull(),
    firstSeen: timestamp('first_seen', { withTimezone: true }).notNull(),
    lastSeen: timestamp('last_seen', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.url] })],
);

/** Every content address that has been live: none may disappear without a redirect (ADR 0005). */
export const publishedUrls = pgTable('published_urls', {
  url: text('url').primaryKey(),
  firstLiveAt: timestamp('first_live_at', { withTimezone: true }).notNull(),
});

/**
 * Slug changes waiting for the content Release that puts them live (#158). When it does, the
 * Learners' Progress and Checkpoint answers move from the old address to the new one.
 */
export const contentMoves = pgTable('content_moves', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  /** 'lesson' moves one Lesson; 'path' moves a Path and every Lesson in it. */
  kind: text('kind').notNull(),
  fromPath: text('from_path').notNull(),
  fromSlug: text('from_slug').notNull(),
  toPath: text('to_path').notNull(),
  toSlug: text('to_slug').notNull(),
  createdAt: createdAt(),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
});

/** Media files by content hash (interim: the media library moves originals to the disk store, #153). */
export const contentMedia = pgTable('content_media', {
  sha256: text('sha256').primaryKey(),
  bytes: bytea('bytes').notNull(),
  createdAt: createdAt(),
});

/**
 * The media library (spec #139, ticket #153): one row per original image, stored on disk by content
 * hash (MEDIA_DIR). Revisions refer to images by hash in their `media`. `content_media` held the
 * bytes before this and is emptied as they move to disk.
 */
export const media = pgTable('media', {
  sha256: text('sha256').primaryKey(),
  /** The uploaded file's name, for finding it again. */
  filename: text('filename').notNull(),
  type: text('type').notNull(),
  size: bigint('size', { mode: 'number' }).notNull(),
  width: bigint('width', { mode: 'number' }),
  height: bigint('height', { mode: 'number' }),
  /** Default alt text, suggested on insert; each figure keeps its own. */
  alt: text('alt').notNull().default(''),
  uploadedBy: text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  /** Set by the daily sweep when no Revision uses it; deleted 30 days later. */
  unusedSince: timestamp('unused_since', { withTimezone: true }),
});

/**
 * Releases (ADR 0007, ADR 0009; ticket #143): code Releases (a tag or a staging deploy) and
 * content Releases (started by Publish). One row per rebuild of this environment.
 *   pending → building → live → replaced            (the next Release went live)
 *                     ↘ failed                       (checks or smoke failed; rolled back)
 *   live → rollback-requested → rolled-back          (an Admin rolled it back; the one before is live again)
 */
export const releases = pgTable(
  'releases',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    kind: text('kind').notNull(),
    status: text('status').notNull(),
    /** The code it runs (the commit). */
    revision: text('revision'),
    /** Its folder on the server, once built. */
    releaseDir: text('release_dir'),
    requestedBy: text('requested_by').references(() => users.id, { onDelete: 'set null' }),
    /** When the last Publish joined it: a content Release waits for a quiet moment. */
    lastRequestAt: timestamp('last_request_at', { withTimezone: true }),
    error: text('error'),
    createdAt: createdAt(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('releases_created_idx').on(t.createdAt),
    check('releases_kind', sql`${t.kind} in ('code', 'content')`),
    check('releases_status', sql`${t.status} in ('pending', 'building', 'live', 'replaced', 'failed', 'rollback-requested', 'rolled-back')`),
  ],
);

/** What a content Release moves: each item from one Published Revision (or none) to the next. */
export const releaseItems = pgTable(
  'release_items',
  {
    releaseId: bigint('release_id', { mode: 'number' })
      .notNull()
      .references(() => releases.id, { onDelete: 'cascade' }),
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => contentItems.id, { onDelete: 'cascade' }),
    fromRevisionId: bigint('from_revision_id', { mode: 'number' }).references(() => contentRevisions.id),
    toRevisionId: bigint('to_revision_id', { mode: 'number' })
      .notNull()
      .references(() => contentRevisions.id),
    /** The item's state before (a first Publish moves it from Draft). */
    fromState: text('from_state').notNull(),
  },
  (t) => [primaryKey({ columns: [t.releaseId, t.itemId] })],
);

/**
 * Comments on a Path or Lesson (spec #139, ticket #151): Reviewers, Editors and Admins leave them
 * beside the item in the editor. Plain text; they never change content.
 */
export const contentComments = pgTable(
  'content_comments',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    itemId: bigint('item_id', { mode: 'number' })
      .notNull()
      .references(() => contentItems.id, { onDelete: 'cascade' }),
    authorId: text('author_id').references(() => users.id, { onDelete: 'set null' }),
    body: text('body').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('content_comments_item_idx').on(t.itemId, t.createdAt)],
);

/**
 * Agent authoring (spec #139, ticket #154): bearer tokens for the authoring API, stored as a
 * SHA-256 hash. Each opens one thing: authoring, as the one "Agent" Account with an Editor's content
 * permissions, reading the metrics totals, or the founder's support desk.
 */
export const agentTokens = pgTable('agent_tokens', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  /** Which agent or job it's for, e.g. "content-bot". */
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  /** What it opens: 'authoring', 'metrics' or 'support' (authoring/tokens.ts). */
  scope: text('scope').notNull().default('authoring'),
  reason: text('reason').notNull(),
  createdAt: createdAt(),
  lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

/**
 * Search Console (spec #139, ticket #160): Google's search analytics, imported daily by day, query
 * and page. Google keeps 16 months; this keeps what has been imported. No personal data: queries
 * are aggregate and Google omits rare ones.
 */
export const searchAnalytics = pgTable(
  'search_analytics',
  {
    day: date('day').notNull(),
    query: text('query').notNull(),
    page: text('page').notNull(),
    clicks: bigint('clicks', { mode: 'number' }).notNull(),
    impressions: bigint('impressions', { mode: 'number' }).notNull(),
    /** Average position that day, as Google reports it. */
    position: doublePrecision('position').notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.query, t.page] })],
);

/** The last URL inspection of each page (#160), kept so the report shows it without spending quota. */
export const urlInspections = pgTable('url_inspections', {
  url: text('url').primaryKey(),
  result: jsonb('result').$type<Record<string, unknown>>().notNull(),
  inspectedAt: timestamp('inspected_at', { withTimezone: true }).notNull(),
});

/**
 * Soft locks (spec #139, ticket #148): one writer edits an item at a time. The editor checks in
 * (seen_at) while it's open; saves mark activity (active_at). A lock nobody has checked in on for
 * a while lapses; one whose holder has gone quiet can be taken over. Their last save is kept.
 */
export const contentLocks = pgTable('content_locks', {
  itemId: bigint('item_id', { mode: 'number' })
    .primaryKey()
    .references(() => contentItems.id, { onDelete: 'cascade' }),
  holderId: text('holder_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  acquiredAt: timestamp('acquired_at', { withTimezone: true }).notNull(),
  seenAt: timestamp('seen_at', { withTimezone: true }).notNull(),
  activeAt: timestamp('active_at', { withTimezone: true }).notNull(),
});

/** The last email each Member got about each forum thread (plan 3b): at most one an hour. */
export const forumNotices = pgTable(
  'forum_notices',
  {
    userId: text('user_id')
      .notNull()
      .references(() => communityMembers.userId, { onDelete: 'cascade' }),
    threadId: bigint('thread_id', { mode: 'number' })
      .notNull()
      .references(() => forumThreads.id, { onDelete: 'cascade' }),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.threadId] }), index('forum_notices_thread_idx').on(t.threadId)],
);

/** Weekly forum digests sent (plan 3b): one per Member per week, the week named by its Monday. */
export const forumDigests = pgTable(
  'forum_digests',
  {
    userId: text('user_id')
      .notNull()
      .references(() => communityMembers.userId, { onDelete: 'cascade' }),
    week: date('week').notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.week] })],
);

/**
 * Images in forum posts (plan 3b): re-encoded, without metadata. In Postgres, not the media folder,
 * whose backups are never deleted: these go with their post or Account, and from backups in 30 days.
 * Without a post yet, only their uploader can use them, and they're deleted after a day.
 */
export const forumImages = pgTable(
  'forum_images',
  {
    /** 32 random hex digits: the address can't be guessed. */
    id: text('id').primaryKey(),
    uploaderId: text('uploader_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    postId: bigint('post_id', { mode: 'number' }).references(() => forumPosts.id, { onDelete: 'cascade' }),
    /** WebP. */
    bytes: bytea('bytes').notNull(),
    width: bigint('width', { mode: 'number' }).notNull(),
    height: bigint('height', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [index('forum_images_post_idx').on(t.postId), index('forum_images_uploader_idx').on(t.uploaderId, t.createdAt)],
);

/** Village badges (plan 3b): awarded by a Moderator, shown on the profile and by the Member's posts. */
export const communityBadges = pgTable(
  'community_badges',
  {
    userId: text('user_id')
      .notNull()
      .references(() => communityMembers.userId, { onDelete: 'cascade' }),
    /** The village's address on hw101.me (/villages/<village>). */
    village: text('village').notNull(),
    kind: text('kind').$type<'attended' | 'crew' | 'winner'>().notNull(),
    awardedBy: text('awarded_by').references(() => users.id, { onDelete: 'set null' }),
    awardedAt: timestamp('awarded_at', { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.village, t.kind] })],
);
