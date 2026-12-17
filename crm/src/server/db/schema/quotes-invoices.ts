import {
  bigint,
  boolean,
  date,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const tenantCol = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' });
const minor = (name: string) => bigint(name, { mode: 'number' });

// Migrations 1175 to 1177 (SPEC-3-04, 3-05, 3-06). Integer cents, USD only.

export const docCounters = pgTable('doc_counters', {
  tenantId: tenantCol(),
  kind: text().notNull(),
  lastValue: integer('last_value').notNull().default(0)
});

export const quotes = pgTable(
  'quotes',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    number: text().notNull(),
    contactId: uuid('contact_id'),
    dealId: uuid('deal_id'),
    parentQuoteId: uuid('parent_quote_id'),
    revision: integer().notNull().default(1),
    title: text().notNull(),
    status: text().notNull().default('draft'),
    currency: text().notNull().default('USD'),
    taxRateBps: integer('tax_rate_bps').notNull().default(0),
    subtotalMinor: minor('subtotal_minor').notNull().default(0),
    taxMinor: minor('tax_minor').notNull().default(0),
    totalMinor: minor('total_minor').notNull().default(0),
    taxLabel: text('tax_label'),
    validUntil: date('valid_until', { mode: 'string' }),
    termsText: text('terms_text'),
    termsHash: text('terms_hash'),
    sentAt: ts('sent_at'),
    acceptedAt: ts('accepted_at'),
    createdBy: uuid('created_by'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
    deletedAt: ts('deleted_at')
  },
  (t) => [
    unique('quotes_tenant_id_number_key').on(t.tenantId, t.number),
    index('quotes_tenant_status_idx').on(t.tenantId, t.status, t.createdAt)
  ]
);

export const quoteLines = pgTable('quote_lines', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  quoteId: uuid('quote_id').notNull(),
  position: integer().notNull(),
  description: text().notNull(),
  quantity: numeric({ precision: 12, scale: 3, mode: 'number' }).notNull(),
  unitPriceMinor: minor('unit_price_minor').notNull(),
  lineTotalMinor: minor('line_total_minor').notNull(),
  taxable: boolean().notNull().default(false),
  optional: boolean().notNull().default(false)
});

export const quoteLinks = pgTable('quote_links', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  quoteId: uuid('quote_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const quoteAcceptances = pgTable('quote_acceptances', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  quoteId: uuid('quote_id').notNull().unique(),
  acceptedName: text('accepted_name').notNull(),
  acceptedEmail: text('accepted_email'),
  ip: inet(),
  userAgent: text('user_agent'),
  termsHash: text('terms_hash').notNull(),
  totalMinorAtAccept: minor('total_minor_at_accept').notNull(),
  acceptedAt: ts('accepted_at').notNull().defaultNow()
});

export const quoteViews = pgTable('quote_views', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  quoteId: uuid('quote_id').notNull(),
  viewedAt: ts('viewed_at').notNull().defaultNow(),
  ipHash: text('ip_hash')
});

export const invoices = pgTable('invoices', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  number: text(),
  quoteId: uuid('quote_id'),
  contactId: uuid('contact_id'),
  dealId: uuid('deal_id'),
  scheduleMilestoneId: uuid('schedule_milestone_id'),
  kind: text().notNull().default('invoice'),
  status: text().notNull().default('draft'),
  currency: text().notNull().default('USD'),
  taxRateBps: integer('tax_rate_bps').notNull().default(0),
  subtotalMinor: minor('subtotal_minor').notNull().default(0),
  taxMinor: minor('tax_minor').notNull().default(0),
  totalMinor: minor('total_minor').notNull().default(0),
  amountPaidMinor: minor('amount_paid_minor').notNull().default(0),
  overpaidMinor: minor('overpaid_minor').notNull().default(0),
  amountRefundedMinor: minor('amount_refunded_minor').notNull().default(0),
  dueOn: date('due_on', { mode: 'string' }),
  issuedAt: ts('issued_at'),
  paidAt: ts('paid_at'),
  voidedAt: ts('voided_at'),
  connectionId: uuid('connection_id'),
  providerExternalId: text('provider_external_id'),
  paymentUrl: text('payment_url'),
  termsText: text('terms_text'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at')
});

export const invoiceLines = pgTable('invoice_lines', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  invoiceId: uuid('invoice_id').notNull(),
  position: integer().notNull(),
  description: text().notNull(),
  quantity: numeric({ precision: 12, scale: 3, mode: 'number' }).notNull(),
  unitPriceMinor: minor('unit_price_minor').notNull(),
  lineTotalMinor: minor('line_total_minor').notNull(),
  taxable: boolean().notNull().default(false),
  quoteLineId: uuid('quote_line_id')
});

export const payments = pgTable('payments', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  invoiceId: uuid('invoice_id').notNull(),
  connectionId: uuid('connection_id'),
  providerExternalId: text('provider_external_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  amountMinor: minor('amount_minor').notNull(),
  method: text().notNull(),
  verified: boolean().notNull(),
  reference: text(),
  proofFileKey: text('proof_file_key'),
  status: text().notNull().default('succeeded'),
  receivedAt: ts('received_at').notNull(),
  recordedBy: uuid('recorded_by'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const refunds = pgTable('refunds', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  paymentId: uuid('payment_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amountMinor: minor('amount_minor').notNull(),
  reason: text().notNull(),
  providerExternalId: text('provider_external_id'),
  idempotencyKey: text('idempotency_key').notNull(),
  status: text().notNull().default('pending'),
  requestedBy: uuid('requested_by'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const invoiceDeliveries = pgTable('invoice_deliveries', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  invoiceId: uuid('invoice_id').notNull(),
  channel: text().notNull(),
  purpose: text().notNull().default('invoice'),
  gateDecision: jsonb('gate_decision').notNull().default({}),
  providerMessageId: text('provider_message_id'),
  sentAt: ts('sent_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const invoiceViews = pgTable('invoice_views', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  invoiceId: uuid('invoice_id').notNull(),
  viewedAt: ts('viewed_at').notNull().defaultNow(),
  ipHash: text('ip_hash')
});

export const invoiceLinks = pgTable('invoice_links', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  invoiceId: uuid('invoice_id').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const paymentSchedules = pgTable('payment_schedules', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  quoteId: uuid('quote_id'),
  dealId: uuid('deal_id'),
  contactId: uuid('contact_id'),
  totalMinor: minor('total_minor').notNull(),
  currency: text().notNull().default('USD'),
  status: text().notNull().default('draft'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const scheduleMilestones = pgTable('schedule_milestones', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  scheduleId: uuid('schedule_id').notNull(),
  position: integer().notNull(),
  label: text().notNull(),
  amountMinor: minor('amount_minor').notNull(),
  triggerKind: text('trigger_kind').notNull(),
  triggerStageId: uuid('trigger_stage_id'),
  dueOn: date('due_on', { mode: 'string' }),
  status: text().notNull().default('pending'),
  invoiceId: uuid('invoice_id'),
  becameDueAt: ts('became_due_at')
});
