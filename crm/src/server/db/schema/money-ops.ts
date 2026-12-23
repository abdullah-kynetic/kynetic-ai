import {
  bigint,
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const tenantCol = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' });
const big = (name: string) => bigint(name, { mode: 'number' });

// Migrations 1370 to 1372 (SPEC-3-08 usage rebilling, SPEC-3-09 collections, SPEC-3-10 tax settings).

export const rebillRules = pgTable('rebill_rules', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  meter: text().notNull(),
  mode: text().notNull(),
  markupBps: integer('markup_bps'),
  unitPriceMicros: big('unit_price_micros'),
  includedUnits: big('included_units'),
  minimumChargeMinor: big('minimum_charge_minor'),
  effectiveFrom: date('effective_from').notNull(),
  effectiveTo: date('effective_to'),
  active: boolean().notNull().default(false),
  createdBy: uuid('created_by'),
  note: text(),
  createdAt: ts('created_at').notNull().defaultNow(),
  activatedAt: ts('activated_at'),
  activatedBy: uuid('activated_by')
});

export const rebillRuns = pgTable('rebill_runs', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  period: text().notNull(),
  status: text().notNull().default('preview'),
  totalMinor: big('total_minor').notNull().default(0),
  costTotalMinor: big('cost_total_minor').notNull().default(0),
  hasUnknownCost: boolean('has_unknown_cost').notNull().default(false),
  unknownCostDays: date('unknown_cost_days').array().notNull().default([]),
  acknowledgedUnknown: boolean('acknowledged_unknown').notNull().default(false),
  approvedBy: uuid('approved_by'),
  approvedAt: ts('approved_at'),
  stripeInvoiceItemIds: jsonb('stripe_invoice_item_ids'),
  invoicedAt: ts('invoiced_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const rebillLines = pgTable('rebill_lines', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  runId: uuid('run_id').notNull(),
  kind: text().notNull().default('usage'),
  meter: text().notNull(),
  adjustsPeriod: text('adjusts_period'),
  units: big('units').notNull(),
  costMicros: big('cost_micros').notNull(),
  billedMinor: big('billed_minor').notNull(),
  ruleId: uuid('rule_id'),
  explanation: text().notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const collectionPolicies = pgTable('collection_policies', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  firstReminderAuto: boolean('first_reminder_auto').notNull().default(false),
  firstReminderAfterDays: integer('first_reminder_after_days').notNull().default(1),
  cadenceDays: integer('cadence_days').array().notNull().default([7, 14, 30]),
  channels: text().array().notNull().default(['email']),
  minDaysBetween: integer('min_days_between').notNull().default(5),
  maxReminders: integer('max_reminders').notNull().default(5),
  templateIds: jsonb('template_ids'),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const collectionCases = pgTable('collection_cases', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  invoiceId: uuid('invoice_id').notNull(),
  contactId: uuid('contact_id'),
  status: text().notNull().default('open'),
  openedAt: ts('opened_at').notNull().defaultNow(),
  closedAt: ts('closed_at'),
  nextDraftOn: date('next_draft_on'),
  remindersSent: integer('reminders_sent').notNull().default(0),
  lastSentAt: ts('last_sent_at'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const collectionActions = pgTable('collection_actions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  caseId: uuid('case_id').notNull(),
  step: integer().notNull(),
  channel: text().notNull(),
  body: text().notNull(),
  status: text().notNull().default('pending_approval'),
  warning: text(),
  draftedAt: ts('drafted_at').notNull().defaultNow(),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  gateDecision: jsonb('gate_decision'),
  retryAt: ts('retry_at'),
  sentAt: ts('sent_at'),
  providerMessageId: text('provider_message_id')
});

export const tenantTaxSettings = pgTable('tenant_tax_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  taxLabel: text('tax_label'),
  defaultRateBps: integer('default_rate_bps'),
  taxRegistrationText: text('tax_registration_text'),
  showTaxLine: boolean('show_tax_line').notNull().default(true),
  disclaimerVersion: integer('disclaimer_version'),
  disclaimerAcknowledgedAt: ts('disclaimer_acknowledged_at'),
  disclaimerAcknowledgedBy: uuid('disclaimer_acknowledged_by'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

// Migration 1550 (SPEC-3-03, S3-14): one payment connection per client per processor.
export const paymentConnections = pgTable('payment_connections', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  provider: text().notNull(),
  mode: text().notNull().default('test'),
  externalAccountId: text('external_account_id'),
  status: text().notNull().default('pending'),
  health: text().notNull().default('unknown'),
  lastHealthAt: ts('last_health_at'),
  capabilities: jsonb().notNull().default({}),
  webhookKey: text('webhook_key'),
  isDefault: boolean('is_default').notNull().default(false),
  connectNonceHash: text('connect_nonce_hash'),
  connectNonceExpiresAt: ts('connect_nonce_expires_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  endedAt: ts('ended_at')
});
