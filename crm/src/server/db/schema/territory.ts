import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants, users } from './baseline';

/** SPEC-T-01: platform data. Runtime access goes only through the admin_territory_* functions. */
export const territorySettings = pgTable('territory_settings', {
  singleton: boolean().primaryKey().notNull().default(true),
  radiusMiles: numeric('radius_miles', { precision: 6, scale: 2 }).notNull().default('60'),
  borderlineMarginMiles: numeric('borderline_margin_miles', { precision: 6, scale: 2 })
    .notNull()
    .default('5'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'restrict' }),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow()
});

export const territories = pgTable(
  'territories',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    niche: text().notNull(),
    label: text(),
    centerLat: numeric('center_lat', { precision: 9, scale: 6 }).notNull(),
    centerLng: numeric('center_lng', { precision: 9, scale: 6 }).notNull(),
    status: text().notNull(),
    borderlineNeighbors: jsonb('borderline_neighbors')
      .notNull()
      .default(sql`'[]'::jsonb`),
    rulingNote: text('ruling_note'),
    ruledBy: uuid('ruled_by').references(() => users.id, { onDelete: 'restrict' }),
    ruledAt: timestamp('ruled_at', { withTimezone: true, mode: 'string' }),
    releaseReason: text('release_reason'),
    releasedAt: timestamp('released_at', { withTimezone: true, mode: 'string' }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (table) => [
    check(
      'territories_status_check',
      sql`${table.status} IN ('active', 'pending_ruling', 'released')`
    )
  ]
);
