import { sql } from 'drizzle-orm';
import { check, date, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants, users } from './baseline';

/** Staff-only lifecycle stage for the client board. Runtime access goes through admin functions. */
export const clientLifecycle = pgTable(
  'client_lifecycle',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    stage: text().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'restrict'
    })
  },
  (table) => [
    check(
      'client_lifecycle_stage_check',
      sql`${table.stage} IN ('onboarding', 'live', 'at_risk', 'churned', 'demo')`
    )
  ]
);

/** S1-14: staff-only per-client dates and term for the fee-free cancel rule. Access via admin_client_terms_*. */
export const clientEngagementTerms = pgTable('client_engagement_terms', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  targetGoLive: date('target_go_live', { mode: 'string' }),
  handoffAt: date('handoff_at', { mode: 'string' }),
  /** S1-19: contract signing date, the start of the onboarding-speed count. */
  signedOn: date('signed_on', { mode: 'string' }),
  /** S1-20: the saved audit (a deal or a prospect) the client's payback view reads; at most one is set. */
  auditDealId: uuid('audit_deal_id'),
  auditProspectId: uuid('audit_prospect_id'),
  termStart: date('term_start', { mode: 'string' }),
  termMonths: integer('term_months'),
  monthlyCents: integer('monthly_cents'),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedBy: uuid('updated_by').references(() => users.id, {
    onDelete: 'restrict'
  })
});
