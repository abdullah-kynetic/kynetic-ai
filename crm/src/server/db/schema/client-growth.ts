import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { contacts, tenants, users } from './baseline';

/**
 * Client growth tables (Lane A): review requests and client referrals.
 * Quote, nurture and ad-spend tables land here with their own migrations. Every table is tenant
 * scoped with forced RLS and a composite contact foreign key so a row cannot point across tenants.
 */

export const REVIEW_REQUEST_CHANNELS = ['sms', 'email'] as const;
export const REVIEW_REQUEST_STATUSES = ['queued', 'sent', 'completed', 'cancelled'] as const;

/** A review request a client asked us to send. Rows start `queued` and nothing leaves the portal. */
export const reviewRequests = pgTable(
  'review_requests',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').notNull(),
    channel: text().notNull(),
    status: text().default('queued').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
    createdBy: uuid('created_by').references(() => users.id),
    source: text().default('manual').notNull(),
    sourceRef: uuid('source_ref'),
    sendAfter: timestamp('send_after', { withTimezone: true, mode: 'string' }),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }),
    clickedAt: timestamp('clicked_at', { withTimezone: true, mode: 'string' }),
    cancelReason: text('cancel_reason'),
    linkTokenHash: text('link_token_hash')
  },
  (table) => [
    unique('review_requests_tenant_id_id_key').on(table.tenantId, table.id),
    index('review_requests_tenant_requested_idx').on(table.tenantId, table.requestedAt),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id]
    }).onDelete('restrict'),
    check('review_requests_channel_check', sql`${table.channel} IN ('sms', 'email')`),
    check(
      'review_requests_status_check',
      sql`${table.status} IN ('queued', 'sent', 'completed', 'cancelled')`
    )
  ]
);

/** One client-to-client referral. Rewards are edited by the owner only. */
export const clientReferrals = pgTable(
  'client_referrals',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    referrerContactId: uuid('referrer_contact_id').notNull(),
    refereeContactId: uuid('referee_contact_id'),
    refereeName: text('referee_name').notNull(),
    refereePhone: text('referee_phone'),
    status: text().default('new').notNull(),
    rewardCents: integer('reward_cents').default(0).notNull(),
    rewardStatus: text('reward_status').default('none').notNull(),
    notes: text().default('').notNull(),
    createdBy: uuid('created_by').references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    /** SPEC-RR-01: the referral request that prompted this referral, when linked. */
    requestId: uuid('request_id')
  },
  (table) => [
    unique('client_referrals_tenant_id_id_key').on(table.tenantId, table.id),
    index('client_referrals_tenant_created_idx').on(table.tenantId, table.createdAt),
    index('client_referrals_tenant_status_idx').on(table.tenantId, table.status),
    foreignKey({
      columns: [table.tenantId, table.referrerContactId],
      foreignColumns: [contacts.tenantId, contacts.id]
    }).onDelete('restrict'),
    foreignKey({
      columns: [table.tenantId, table.refereeContactId],
      foreignColumns: [contacts.tenantId, contacts.id]
    }).onDelete('set null'),
    check(
      'client_referrals_status_check',
      sql`${table.status} IN ('new', 'contacted', 'booked', 'won', 'lost')`
    ),
    check(
      'client_referrals_reward_status_check',
      sql`${table.rewardStatus} IN ('none', 'pending', 'paid')`
    ),
    check('client_referrals_reward_cents_check', sql`${table.rewardCents} >= 0`),
    check('client_referrals_referee_name_check', sql`length(btrim(${table.refereeName})) > 0`)
  ]
);

export type ReviewRequest = typeof reviewRequests.$inferSelect;
export type ClientReferral = typeof clientReferrals.$inferSelect;

/** SPEC-2-07: per-tenant settings for automatic review requests. */
export const reviewSettings = pgTable('review_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  autoRequestEnabled: boolean('auto_request_enabled').default(false).notNull(),
  delayMinutes: integer('delay_minutes').default(1440).notNull(),
  windowDays: integer('window_days').default(90).notNull(),
  channelPreference: text('channel_preference').default('sms_then_email').notNull(),
  messageTemplate: text('message_template'),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

/** SPEC-2-08 Part A: the client's Google review link. */
export const reviewProfiles = pgTable('review_profiles', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  googleReviewUrl: text('google_review_url'),
  connectionStatus: text('connection_status').default('none').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  updatedBy: uuid('updated_by').references(() => users.id),
  // Migration 1330 (SPEC-2-08 Part B). The Google authorization itself lives in tenant_secrets.
  googlePlaceId: text('google_place_id'),
  gbpLocationId: text('gbp_location_id'),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true, mode: 'string' }),
  lastError: text('last_error')
});

/** Migration 1330. Reviews read from Google, shown as received; never used to decide whom to ask. */
export const reviewItems = pgTable('review_items', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  source: text().default('google').notNull(),
  externalId: text('external_id').notNull(),
  rating: smallint(),
  reviewerDisplayName: text('reviewer_display_name'),
  comment: text(),
  publishedAt: timestamp('published_at', { withTimezone: true, mode: 'string' }).notNull(),
  fetchedAt: timestamp('fetched_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

/** SPEC-RR-01: per-tenant settings for referral requests. */
export const referralRequestSettings = pgTable('referral_request_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  minDaysSinceJob: integer('min_days_since_job').default(14).notNull(),
  windowDays: integer('window_days').default(180).notNull(),
  channelPreference: text('channel_preference').default('sms_then_email').notNull(),
  messageTemplate: text('message_template'),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

/** SPEC-RR-01: contacts a staff user marked as happy past clients. A person decides; nothing infers it. */
export const referralAudience = pgTable(
  'referral_audience',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').notNull(),
    markedBy: uuid('marked_by').references(() => users.id, { onDelete: 'set null' }),
    markedAt: timestamp('marked_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    note: text().default('').notNull(),
    removedAt: timestamp('removed_at', { withTimezone: true, mode: 'string' })
  },
  (table) => [
    unique('referral_audience_tenant_id_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id]
    }).onDelete('restrict')
  ]
);

export const REFERRAL_REQUEST_CHANNELS = ['sms', 'email'] as const;
export const REFERRAL_REQUEST_STATUSES = ['queued', 'sent', 'completed', 'cancelled'] as const;

/** SPEC-RR-01: one ask to one happy past client. Sent only through the outbound gate, flag off by default. */
export const referralRequests = pgTable(
  'referral_requests',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id').notNull(),
    channel: text().notNull(),
    status: text().default('queued').notNull(),
    source: text().default('manual').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    sendAfter: timestamp('send_after', { withTimezone: true, mode: 'string' }),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }),
    completedAt: timestamp('completed_at', { withTimezone: true, mode: 'string' }),
    cancelReason: text('cancel_reason'),
    consentId: uuid('consent_id'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' })
  },
  (table) => [
    unique('referral_requests_tenant_id_id_key').on(table.tenantId, table.id),
    foreignKey({
      columns: [table.tenantId, table.contactId],
      foreignColumns: [contacts.tenantId, contacts.id]
    }).onDelete('restrict')
  ]
);
