import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { agencyWorkspaces } from './agency';
import { deals, users } from './baseline';

/** Synthetic prospects moving through enrichment before they become Sales deals. */
export const agencyProspects = pgTable(
  'agency_prospects',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
    businessName: text('business_name').notNull(),
    source: text().notNull(),
    stage: text().notNull().default('scraped'),
    website: text(),
    phone: text(),
    email: text(),
    ownerName: text('owner_name'),
    city: text(),
    state: text(),
    movedDealId: uuid('moved_deal_id').references(() => deals.id, {
      onDelete: 'restrict'
    }),
    movedAt: timestamp('moved_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('agency_prospects_tenant_stage_idx').on(t.tenantId, t.stage, t.createdAt.desc()),
    check(
      'agency_prospects_business_name_check',
      sql`length(btrim(${t.businessName})) between 1 and 200`
    ),
    check(
      'agency_prospects_source_check',
      sql`${t.source} in ('google_maps','directory','referral','manual')`
    ),
    check(
      'agency_prospects_stage_check',
      sql`${t.stage} in ('scraped','half_enriched','fully_enriched')`
    ),
    check('agency_prospects_check', sql`(${t.movedDealId} is null) = (${t.movedAt} is null)`)
  ]
);

/** SPEC-PR-11: audit-call numbers saved as numbered versions on a prospect or a deal. Append-only. */
export const agencyAuditInputs = pgTable(
  'agency_audit_inputs',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
    dealId: uuid('deal_id'),
    prospectId: uuid('prospect_id').references(() => agencyProspects.id, {
      onDelete: 'restrict'
    }),
    version: integer().notNull(),
    newLeadsPerMonth: integer('new_leads_per_month').notNull(),
    leadToJobRateBps: integer('lead_to_job_rate_bps').notNull(),
    missedCallsPerMonth: integer('missed_calls_per_month').notNull(),
    quotesPerMonth: integer('quotes_per_month').notNull(),
    quoteCloseRateBps: integer('quote_close_rate_bps').notNull(),
    pastContacts: integer('past_contacts').notNull(),
    avgJobRevenueCents: bigint('avg_job_revenue_cents', {
      mode: 'number'
    }).notNull(),
    locations: integer().notNull(),
    founder: boolean().notNull().default(false),
    note: text().notNull().default(''),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId, t.dealId],
      foreignColumns: [deals.tenantId, deals.id]
    }).onDelete('restrict'),
    uniqueIndex('agency_audit_inputs_deal_version')
      .on(t.tenantId, t.dealId, t.version)
      .where(sql`${t.dealId} is not null`),
    uniqueIndex('agency_audit_inputs_prospect_version')
      .on(t.tenantId, t.prospectId, t.version)
      .where(sql`${t.prospectId} is not null`),
    check(
      'agency_audit_inputs_subject_check',
      sql`(${t.dealId} is null) <> (${t.prospectId} is null)`
    )
  ]
);
