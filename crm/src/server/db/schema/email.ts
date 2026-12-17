import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  primaryKey,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

// M4-09 (F-30, F-35): addresses that bounced or complained. RLS lives in migration 0019.
export const emailSuppressions = pgTable(
  'email_suppressions',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    address: text().notNull(),
    reason: text().notNull(),
    providerMessageId: text('provider_message_id'),
    // SPEC-6-04 (migration 1241)
    scope: text().default('all').notNull(),
    source: text().default('provider').notNull(),
    broadcastId: uuid('broadcast_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_suppressions_tenant_id_fkey'
    }).onDelete('restrict'),
    unique('email_suppressions_tenant_id_address_key').on(t.tenantId, t.address),
    check('email_suppressions_address_check', sql`address = lower(address)`),
    check(
      'email_suppressions_reason_check',
      sql`reason IN ('bounced','complained','unsubscribed','manual','invalid')`
    )
  ]
);

// SPEC-6-04: soft bounce log; three in 30 days promote to a suppression.
export const emailSoftBounces = pgTable(
  'email_soft_bounces',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    address: text().notNull(),
    providerMessageId: text('provider_message_id'),
    code: text(),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_soft_bounces_tenant_id_fkey'
    }).onDelete('restrict'),
    index('email_soft_bounces_lookup_idx').on(t.tenantId, t.address, t.occurredAt),
    check('email_soft_bounces_address_check', sql`address = lower(address)`)
  ]
);

// SPEC-6-01 (migration 1240): a tenant's verified sending domain per stream, and its sender identities.
export const emailSendingDomains = pgTable(
  'email_sending_domains',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    stream: text().notNull(),
    domain: text().notNull(),
    resendDomainId: text('resend_domain_id'),
    status: text().default('pending').notNull(),
    records: jsonb().default([]).notNull(),
    dmarcPolicy: text('dmarc_policy'),
    lastCheckedAt: timestamp('last_checked_at', {
      withTimezone: true,
      mode: 'string'
    }),
    verifiedAt: timestamp('verified_at', {
      withTimezone: true,
      mode: 'string'
    }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_sending_domains_tenant_id_fkey'
    }).onDelete('restrict'),
    unique('email_sending_domains_domain_key').on(t.domain)
  ]
);

export const emailSenders = pgTable(
  'email_senders',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    stream: text().notNull(),
    domainId: uuid('domain_id').notNull(),
    fromName: text('from_name').notNull(),
    localPart: text('local_part').notNull(),
    replyTo: text('reply_to'),
    isDefault: boolean('is_default').default(true).notNull(),
    businessAddress: text('business_address')
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_senders_tenant_id_fkey'
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.domainId],
      foreignColumns: [emailSendingDomains.id],
      name: 'email_senders_domain_id_fkey'
    }).onDelete('restrict'),
    index('email_senders_tenant_idx').on(t.tenantId, t.stream)
  ]
);

// SPEC-6-02 (migration 1242): platform-wide email use per UTC day. Global, no tenant_id.
export const emailPlatformUsage = pgTable('email_platform_usage', {
  day: date({ mode: 'string' }).primaryKey().notNull(),
  systemSent: integer('system_sent').default(0).notNull(),
  marketingSent: integer('marketing_sent').default(0).notNull()
});

// SPEC-6-06 (migration 1244): send and bounce counts, and the pause state, per tenant and stream.
export const emailStreamStats = pgTable(
  'email_stream_stats',
  {
    tenantId: uuid('tenant_id').notNull(),
    stream: text().notNull(),
    day: date({ mode: 'string' }).notNull(),
    sent: integer().default(0).notNull(),
    delivered: integer().default(0).notNull(),
    hardBounced: integer('hard_bounced').default(0).notNull(),
    softBounced: integer('soft_bounced').default(0).notNull(),
    complained: integer().default(0).notNull()
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.stream, t.day] }),
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_stream_stats_tenant_id_fkey'
    }).onDelete('restrict')
  ]
);

export const emailStreamState = pgTable(
  'email_stream_state',
  {
    tenantId: uuid('tenant_id').notNull(),
    stream: text().notNull(),
    state: text().default('ok').notNull(),
    reason: text(),
    since: timestamp({ withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    resumedBy: uuid('resumed_by'),
    resumedAt: timestamp('resumed_at', { withTimezone: true, mode: 'string' }),
    note: text()
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.stream] }),
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_stream_state_tenant_id_fkey'
    }).onDelete('restrict')
  ]
);

// SPEC-6-02 (migration 1245): a broadcast and its per-contact recipient rows.
export const emailBroadcasts = pgTable(
  'email_broadcasts',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    name: text().notNull(),
    subject: text().notNull(),
    preheader: text(),
    templateId: uuid('template_id'),
    bodySnapshot: jsonb('body_snapshot').default({}).notNull(),
    senderId: uuid('sender_id').notNull(),
    segment: jsonb().default({}).notNull(),
    segmentCountPreview: integer('segment_count_preview'),
    status: text().default('draft').notNull(),
    pauseReason: text('pause_reason'),
    scheduledAt: timestamp('scheduled_at', {
      withTimezone: true,
      mode: 'string'
    }),
    throttlePerHour: integer('throttle_per_hour').default(500).notNull(),
    testSentAt: timestamp('test_sent_at', {
      withTimezone: true,
      mode: 'string'
    }),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }),
    finishedAt: timestamp('finished_at', {
      withTimezone: true,
      mode: 'string'
    }),
    failedBatches: integer('failed_batches').default(0).notNull(),
    counts: jsonb().default({}).notNull(),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_broadcasts_tenant_id_fkey'
    }).onDelete('restrict'),
    index('email_broadcasts_status_idx').on(t.tenantId, t.status, t.scheduledAt)
  ]
);

export const emailBroadcastRecipients = pgTable(
  'email_broadcast_recipients',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    broadcastId: uuid('broadcast_id').notNull(),
    contactId: uuid('contact_id').notNull(),
    address: text().notNull(),
    status: text().default('queued').notNull(),
    skipReason: text('skip_reason'),
    messageId: uuid('message_id'),
    sentAt: timestamp('sent_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_broadcast_recipients_tenant_id_fkey'
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.broadcastId],
      foreignColumns: [emailBroadcasts.id],
      name: 'email_broadcast_recipients_broadcast_id_fkey'
    }).onDelete('restrict'),
    unique('email_broadcast_recipients_broadcast_id_contact_id_key').on(t.broadcastId, t.contactId),
    index('email_broadcast_recipients_status_idx').on(t.broadcastId, t.status)
  ]
);

// SPEC-6-05 (migration 1380): reusable email templates (block list) and recorded link clicks.
export const emailTemplates = pgTable(
  'email_templates',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    name: text().notNull(),
    kind: text().default('marketing').notNull(),
    subject: text().notNull(),
    preheader: text(),
    blocks: jsonb().default([]).notNull(),
    version: integer().default(1).notNull(),
    archivedAt: timestamp('archived_at', {
      withTimezone: true,
      mode: 'string'
    }),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_templates_tenant_id_fkey'
    }).onDelete('restrict'),
    unique('email_templates_tenant_id_id_key').on(t.tenantId, t.id),
    check('email_templates_kind_check', sql`kind IN ('marketing','system')`),
    index('email_templates_updated_idx').on(t.tenantId, t.updatedAt)
  ]
);

export const emailClicks = pgTable(
  'email_clicks',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    messageId: uuid('message_id').notNull(),
    contactId: uuid('contact_id'),
    url: text().notNull(),
    clickedAt: timestamp('clicked_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    userAgentClass: text('user_agent_class').notNull(),
    ipHash: text('ip_hash')
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_clicks_tenant_id_fkey'
    }).onDelete('restrict'),
    index('email_clicks_message_idx').on(t.tenantId, t.messageId),
    index('email_clicks_clicked_idx').on(t.tenantId, t.clickedAt)
  ]
);
