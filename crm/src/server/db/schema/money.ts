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
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });
const tenantCol = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' });

// SPEC-3-01
export const webhookReplays = pgTable('webhook_replays', {
  id: uuid().defaultRandom().primaryKey(),
  webhookEventId: uuid('webhook_event_id').notNull(),
  tenantId: uuid('tenant_id'),
  requestedBy: uuid('requested_by').notNull(),
  reason: text().notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});

// SPEC-3-07: append-only. Never UPDATE or DELETE; corrections are reversing transactions.
export const ledgerTransactions = pgTable(
  'ledger_transactions',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    counterpartyTenantId: uuid('counterparty_tenant_id'),
    kind: text().notNull(),
    sourceType: text('source_type').notNull(),
    sourceId: uuid('source_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    occurredAt: ts('occurred_at').notNull(),
    recordedAt: ts('recorded_at').notNull().defaultNow(),
    reversesTransactionId: uuid('reverses_transaction_id'),
    verified: boolean().notNull(),
    memo: text()
  },
  (t) => [
    unique('ledger_transactions_tenant_id_idempotency_key_key').on(t.tenantId, t.idempotencyKey)
  ]
);

export const ledgerEntries = pgTable(
  'ledger_entries',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    transactionId: uuid('transaction_id').notNull(),
    account: text().notNull(),
    side: text().notNull(),
    amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
    currency: text().notNull().default('USD'),
    recordedAt: ts('recorded_at').notNull().defaultNow()
  },
  (t) => [
    index('ledger_entries_account_idx').on(t.tenantId, t.account, t.recordedAt),
    check('ledger_entries_amount_check', sql`amount_minor > 0`)
  ]
);

export const processorBalanceTxns = pgTable('processor_balance_txns', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  connectionId: uuid('connection_id').notNull(),
  externalId: text('external_id').notNull(),
  type: text().notNull(),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  feeMinor: bigint('fee_minor', { mode: 'number' }).notNull().default(0),
  netMinor: bigint('net_minor', { mode: 'number' }).notNull(),
  currency: text().notNull().default('USD'),
  availableOn: date('available_on'),
  occurredAt: ts('occurred_at').notNull()
});

export const reconciliationRuns = pgTable('reconciliation_runs', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  connectionId: uuid('connection_id'),
  periodStart: date('period_start').notNull(),
  periodEnd: date('period_end').notNull(),
  ledgerTotalMinor: bigint('ledger_total_minor', { mode: 'number' }).notNull(),
  processorTotalMinor: bigint('processor_total_minor', {
    mode: 'number'
  }).notNull(),
  differenceMinor: bigint('difference_minor', { mode: 'number' }).notNull(),
  status: text().notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const reconciliationLines = pgTable('reconciliation_lines', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  runId: uuid('run_id').notNull(),
  processorExternalId: text('processor_external_id'),
  ledgerTransactionId: uuid('ledger_transaction_id'),
  state: text().notNull()
});

// SPEC-3-02: admin only. No default amounts.
export const billingPlans = pgTable('billing_plans', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  dealId: uuid('deal_id'),
  name: text().notNull(),
  setupMinor: bigint('setup_minor', { mode: 'number' }).notNull(),
  setupSchedule: jsonb('setup_schedule').notNull().default([]),
  monthlyMinor: bigint('monthly_minor', { mode: 'number' }).notNull(),
  billingStartDate: date('billing_start_date'),
  graceDays: integer('grace_days').notNull(),
  status: text().notNull().default('draft'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const billingSubscriptions = pgTable('billing_subscriptions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  planId: uuid('plan_id').notNull(),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  state: text().notNull().default('pending'),
  currentPeriodEnd: ts('current_period_end'),
  pastDueSince: ts('past_due_since'),
  lastEventProviderCreated: ts('last_event_provider_created'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const billingInvoices = pgTable('billing_invoices', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  subscriptionId: uuid('subscription_id'),
  stripeInvoiceId: text('stripe_invoice_id').notNull(),
  kind: text().notNull(),
  amountDueMinor: bigint('amount_due_minor', { mode: 'number' }).notNull(),
  amountPaidMinor: bigint('amount_paid_minor', { mode: 'number' }).notNull().default(0),
  currency: text().notNull().default('USD'),
  status: text().notNull(),
  hostedInvoiceUrl: text('hosted_invoice_url'),
  dueOn: date('due_on'),
  paidAt: ts('paid_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const billingActions = pgTable('billing_actions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: tenantCol(),
  kind: text().notNull(),
  proposedBy: text('proposed_by').notNull(),
  payload: jsonb().notNull().default({}),
  status: text().notNull().default('proposed'),
  decidedBy: uuid('decided_by'),
  decidedAt: ts('decided_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});
