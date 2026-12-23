import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

// Phase 1 messaging core (SPEC-1-01, 1-03, 1-06, 1-11). The auth token and the full EIN live only in
// tenant_secrets. The web role cannot read tenant_sms_accounts.

export const tenantSmsAccounts = pgTable(
  'tenant_sms_accounts',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    provider: text().default('twilio').notNull(),
    accountSid: text('account_sid'),
    status: text().default('not_created').notNull(),
    friendlyName: text('friendly_name').notNull(),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    closedAt: timestamp('closed_at', { withTimezone: true, mode: 'string' })
  },
  (table) => [
    unique('tenant_sms_accounts_tenant_id_key').on(table.tenantId),
    unique('tenant_sms_accounts_account_sid_key').on(table.accountSid),
    index('tenant_sms_accounts_status_idx')
      .on(table.status)
      .where(sql`status IN ('creating','failed')`),
    check('tenant_sms_accounts_provider_check', sql`provider = 'twilio'`)
  ]
);

export const a2pRegistrations = pgTable(
  'a2p_registrations',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    subaccountId: uuid('subaccount_id')
      .notNull()
      .references(() => tenantSmsAccounts.id, { onDelete: 'restrict' }),
    status: text().default('not_started').notNull(),
    businessLegalName: text('business_legal_name'),
    einLast4: text('ein_last4'),
    businessAddress: jsonb('business_address'),
    website: text(),
    contactName: text('contact_name'),
    contactEmail: text('contact_email'),
    useCase: text('use_case'),
    sampleMessages: jsonb('sample_messages'),
    optInDescription: text('opt_in_description'),
    optInProofUrl: text('opt_in_proof_url'),
    profileSid: text('profile_sid'),
    brandSid: text('brand_sid'),
    campaignSid: text('campaign_sid'),
    messagingServiceSid: text('messaging_service_sid'),
    rejectionCode: text('rejection_code'),
    rejectionReason: text('rejection_reason'),
    submittedAt: timestamp('submitted_at', {
      withTimezone: true,
      mode: 'string'
    }),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    attempt: integer().default(1).notNull()
  },
  (table) => [
    uniqueIndex('a2p_registrations_one_live')
      .on(table.tenantId)
      .where(sql`status NOT IN ('rejected','suspended')`),
    check(
      'a2p_registrations_status_check',
      sql`status IN ('not_started','submitted','pending','approved','rejected','suspended')`
    )
  ]
);

// SPEC-1-21. Manual brand and campaign tracking per client; constraints, RLS and policies live in the SQL.
export const a2pBrandTracking = pgTable('a2p_brand_tracking', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  brandStatus: text('brand_status').default('not_started').notNull(),
  brandSubmittedAt: timestamp('brand_submitted_at', {
    withTimezone: true,
    mode: 'string'
  }),
  brandDecidedAt: timestamp('brand_decided_at', {
    withTimezone: true,
    mode: 'string'
  }),
  brandReason: text('brand_reason'),
  campaignStatus: text('campaign_status').default('not_started').notNull(),
  campaignSubmittedAt: timestamp('campaign_submitted_at', {
    withTimezone: true,
    mode: 'string'
  }),
  campaignDecidedAt: timestamp('campaign_decided_at', {
    withTimezone: true,
    mode: 'string'
  }),
  campaignReason: text('campaign_reason'),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

export const tenantMessagingSettings = pgTable('tenant_messaging_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  stopReply: text('stop_reply'),
  helpReply: text('help_reply'),
  startReply: text('start_reply'),
  treatClearRefusalAsOptOut: boolean('treat_clear_refusal_as_opt_out').default(false).notNull(),
  monthlySmsCapCents: integer('monthly_sms_cap_cents'),
  numberRentCapCents: integer('number_rent_cap_cents'),
  capWarningSentMonth: date('cap_warning_sent_month', { mode: 'string' }),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull()
});

export const messagingRates = pgTable(
  'messaging_rates',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    country: text().notNull(),
    direction: text().notNull(),
    segmentMicros: bigint('segment_micros', { mode: 'number' }).notNull(),
    carrierFeeMicros: bigint('carrier_fee_micros', { mode: 'number' }).default(0).notNull(),
    effectiveFrom: date('effective_from', { mode: 'string' }).notNull()
  },
  (table) => [unique('messaging_rates_key').on(table.country, table.direction, table.effectiveFrom)]
);
