import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { agencyWorkspaces } from './agency';
import { tenants } from './baseline';
import { users } from './baseline';

export const pricingSettings = pgTable(
  'pricing_settings',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
    floorPercent: integer('floor_percent').notNull().default(50),
    ratioCapPercent: integer('ratio_cap_percent'),
    founderPercent: integer('founder_percent').notNull().default(30),
    founderSlots: integer('founder_slots').notNull().default(3),
    extraLocationSetupPercent: integer('extra_location_setup_percent').notNull().default(25),
    extraLocationMonthlyPercent: integer('extra_location_monthly_percent').notNull().default(30),
    termDiscount6Percent: integer('term_discount_6_percent').notNull().default(10),
    termDiscount12Percent: integer('term_discount_12_percent').notNull().default(15),
    tenXMultiple: integer('ten_x_multiple').notNull().default(10),
    founderSlotReturnsOnCancel: boolean('founder_slot_returns_on_cancel').notNull().default(false),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    check('pricing_settings_floor_percent_check', sql`${t.floorPercent} between 0 and 100`),
    check(
      'pricing_settings_ratio_cap_percent_check',
      sql`${t.ratioCapPercent} is null or ${t.ratioCapPercent} between 100 and 100000`
    ),
    check('pricing_settings_founder_percent_check', sql`${t.founderPercent} between 0 and 100`),
    check('pricing_settings_founder_slots_check', sql`${t.founderSlots} between 0 and 100`),
    check(
      'pricing_settings_extra_location_setup_percent_check',
      sql`${t.extraLocationSetupPercent} between 0 and 500`
    ),
    check(
      'pricing_settings_extra_location_monthly_percent_check',
      sql`${t.extraLocationMonthlyPercent} between 0 and 500`
    ),
    check(
      'pricing_settings_term_discount_6_percent_check',
      sql`${t.termDiscount6Percent} between 0 and 100`
    ),
    check(
      'pricing_settings_term_discount_12_percent_check',
      sql`${t.termDiscount12Percent} between 0 and 100`
    ),
    check('pricing_settings_ten_x_multiple_check', sql`${t.tenXMultiple} between 1 and 1000`)
  ]
);

export const pricingCatalogItems = pgTable(
  'pricing_catalog_items',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
    key: text().notNull(),
    name: text().notNull(),
    phase: integer().notNull().default(1),
    setupCents: integer('setup_cents').notNull(),
    monthlyCents: integer('monthly_cents').notNull(),
    anchorSetupCents: integer('anchor_setup_cents'),
    anchorMonthlyCents: integer('anchor_monthly_cents'),
    needsConsent: boolean('needs_consent').notNull().default(false),
    status: text().notNull().default('draft'),
    placement: text().notNull().default('core'),
    sortOrder: integer('sort_order').notNull().default(0),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique('pricing_catalog_items_tenant_id_key_key').on(t.tenantId, t.key),
    unique('pricing_catalog_items_tenant_id_id_key').on(t.tenantId, t.id),
    check('pricing_catalog_items_key_check', sql`${t.key} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('pricing_catalog_items_name_check', sql`char_length(${t.name}) between 1 and 200`),
    check('pricing_catalog_items_phase_check', sql`${t.phase} between 1 and 3`),
    check('pricing_catalog_items_setup_cents_check', sql`${t.setupCents} >= 0`),
    check('pricing_catalog_items_monthly_cents_check', sql`${t.monthlyCents} >= 0`),
    check(
      'pricing_catalog_items_anchor_setup_cents_check',
      sql`${t.anchorSetupCents} is null or ${t.anchorSetupCents} >= 0`
    ),
    check(
      'pricing_catalog_items_anchor_monthly_cents_check',
      sql`${t.anchorMonthlyCents} is null or ${t.anchorMonthlyCents} >= 0`
    ),
    check('pricing_catalog_items_status_check', sql`${t.status} in ('draft','approved')`),
    check(
      'pricing_catalog_items_placement_check',
      sql`${t.placement} in ('core','add_on','custom_project')`
    )
  ]
);

export const founderClients = pgTable(
  'founder_clients',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
    clientTenantId: uuid('client_tenant_id').references(() => tenants.id, {
      onDelete: 'set null'
    }),
    claimedAt: timestamp('claimed_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    claimedBy: uuid('claimed_by').references(() => users.id),
    releasedAt: timestamp('released_at', {
      withTimezone: true,
      mode: 'string'
    }),
    releasedBy: uuid('released_by').references(() => users.id)
  },
  (t) => [unique('founder_clients_tenant_id_client_tenant_id_key').on(t.tenantId, t.clientTenantId)]
);

export const pricingValueAssumptions = pgTable(
  'pricing_value_assumptions',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
    key: text().notNull(),
    value: integer().notNull(),
    updatedBy: uuid('updated_by').references(() => users.id),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.key] }),
    check('pricing_value_assumptions_key_check', sql`${t.key} ~ '^[a-z][a-z0-9_]{1,59}$'`),
    check('pricing_value_assumptions_value_check', sql`${t.value} >= 0`)
  ]
);
