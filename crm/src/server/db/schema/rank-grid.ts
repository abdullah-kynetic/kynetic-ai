import {
  boolean,
  date,
  doublePrecision,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

// SPEC-SEO addendum. Local rank grid and Google Business Profile checklist. Tenant tables with forced RLS
// (migration 1660). Nothing here is sent.
const created = () =>
  timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow();

export const rankGridSettings = pgTable(
  'rank_grid_settings',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    paidEnabled: boolean('paid_enabled').notNull().default(false),
    maxLookupsPerRun: integer('max_lookups_per_run').notNull().default(0),
    maxLookupsPerMonth: integer('max_lookups_per_month').notNull().default(0),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [unique('rank_grid_settings_tenant_id_key').on(t.tenantId)]
);

export const rankGridRuns = pgTable(
  'rank_grid_runs',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    keyword: text().notNull(),
    businessName: text('business_name').notNull().default(''),
    gridShape: text('grid_shape').notNull(),
    pointCount: integer('point_count').notNull(),
    radiusMiles: numeric('radius_miles', { precision: 6, scale: 2 }).notNull(),
    centerLat: doublePrecision('center_lat').notNull(),
    centerLng: doublePrecision('center_lng').notNull(),
    depth: integer().notNull().default(20),
    ranOn: date('ran_on').notNull(),
    source: text().notNull(),
    provider: text().notNull(),
    isSample: boolean('is_sample').notNull(),
    paidLookups: integer('paid_lookups').notNull().default(0),
    note: text().notNull().default(''),
    createdBy: uuid('created_by'),
    createdAt: created()
  },
  (t) => [unique('rank_grid_runs_tenant_id_id_key').on(t.tenantId, t.id)]
);

export const rankGridPoints = pgTable(
  'rank_grid_points',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    runId: uuid('run_id').notNull(),
    pointIndex: integer('point_index').notNull(),
    lat: doublePrecision().notNull(),
    lng: doublePrecision().notNull(),
    status: text().notNull(),
    rank: integer()
  },
  (t) => [
    unique('rank_grid_points_tenant_id_run_id_point_index_key').on(
      t.tenantId,
      t.runId,
      t.pointIndex
    )
  ]
);

export const gbpChecklistItems = pgTable(
  'gbp_checklist_items',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    itemKey: text('item_key').notNull(),
    title: text().notNull(),
    status: text().notNull().default('todo'),
    note: text().notNull().default(''),
    checkedBy: uuid('checked_by'),
    checkedByName: text('checked_by_name').notNull().default(''),
    checkedAt: timestamp('checked_at', { withTimezone: true, mode: 'string' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: created(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique('gbp_checklist_items_tenant_id_item_key_key').on(t.tenantId, t.itemKey),
    unique('gbp_checklist_items_tenant_id_id_key').on(t.tenantId, t.id)
  ]
);
