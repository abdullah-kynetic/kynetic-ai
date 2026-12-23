import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants, users } from './baseline';

/** The systems being built for one client and where each one is. Written by staff through admin functions only. */
export const clientBuildSystems = pgTable(
  'client_build_systems',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    systemKey: text('system_key').notNull(),
    name: text().notNull(),
    outcome: text(),
    stage: text().default('planned').notNull(),
    note: text(),
    /** S1-18: rollout phase of this system (1 to 3) and its pause state. */
    phase: integer().default(1).notNull(),
    pausedAt: timestamp('paused_at', { withTimezone: true, mode: 'string' }),
    pausedBy: uuid('paused_by').references(() => users.id, {
      onDelete: 'restrict'
    }),
    /** S1-19: set by a trigger when the system reaches stage 'live'. */
    liveOn: date('live_on', { mode: 'string' }),
    sortOrder: integer('sort_order').default(0).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (table) => [
    unique('client_build_systems_tenant_key').on(table.tenantId, table.systemKey),
    index('client_build_systems_tenant_idx').on(table.tenantId, table.sortOrder),
    check('client_build_systems_phase_check', sql`${table.phase} BETWEEN 1 AND 3`),
    check(
      'client_build_systems_stage_check',
      sql`${table.stage} IN ('planned', 'building', 'testing', 'live')`
    )
  ]
);

/** S1-18: the phase (1 to 3) a client is in. Staff write through admin functions; the owner reads their own row. */
export const clientPhaseMap = pgTable(
  'client_phase_map',
  {
    tenantId: uuid('tenant_id')
      .primaryKey()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    phase: integer().default(1).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'restrict'
    })
  },
  (table) => [check('client_phase_map_phase_check', sql`${table.phase} BETWEEN 1 AND 3`)]
);
