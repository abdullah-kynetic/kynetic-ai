import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Migration 1630. Constraints and RLS live in the SQL.
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const leadSites = pgTable('lead_sites', {
  tenantId: uuid('tenant_id').primaryKey(),
  serviceSlug: text('service_slug').notNull(),
  serviceLabel: text('service_label').notNull(),
  town: text().notNull(),
  stateCode: text('state_code').notNull(),
  siteConfigPath: text('site_config_path').notNull(),
  trackingStatus: text('tracking_status').notNull().default('placeholder'),
  trackingNumberE164: text('tracking_number_e164'),
  renterName: text('renter_name'),
  renterMonthlyFeeCents: integer('renter_monthly_fee_cents'),
  avgJobValueCents: integer('avg_job_value_cents').notNull(),
  assumedCloseRatePct: integer('assumed_close_rate_pct').notNull().default(20),
  allowedOrigins: text('allowed_origins').array().notNull().default([]),
  receptionist: jsonb().notNull(),
  receptionistStack: text('receptionist_stack').notNull().default('pipecat'),
  isSample: boolean('is_sample').notNull().default(false),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  createdAt: ts('created_at').notNull().defaultNow()
});
