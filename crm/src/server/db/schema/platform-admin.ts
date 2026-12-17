import {
  bigint,
  boolean,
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

/**
 * SPEC-7-08: one row per table counted for a tenant on a UTC day, plus a `_total` row. Platform data:
 * RLS is forced with no policy, so it is read and written only through the platform_* functions.
 */
export const tenantSizeSnapshots = pgTable(
  'tenant_size_snapshots',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    takenAt: timestamp('taken_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    tableName: text('table_name').notNull(),
    rowCount: bigint('row_count', { mode: 'number' }).notNull(),
    approxBytes: bigint('approx_bytes', { mode: 'number' }).notNull(),
    storageBytes: bigint('storage_bytes', { mode: 'number' }),
    method: text().default('column_size_sum').notNull(),
    recordedAt: timestamp('recorded_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (table) => [
    index('tenant_size_snapshots_tenant_idx').on(table.tenantId, table.takenAt.desc()),
    unique('tenant_size_snapshots_tenant_id_taken_at_table_name_key').on(
      table.tenantId,
      table.takenAt,
      table.tableName
    )
  ]
);

/**
 * SPEC-7-08: a tenant deletion request. It has no foreign key to tenants because it outlives the
 * tenant and is the deletion certificate (business name and slug only, no personal data).
 */
export const tenantDeletionRequests = pgTable('tenant_deletion_requests', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  tenantId: uuid('tenant_id').notNull(),
  tenantSlug: text('tenant_slug').notNull(),
  tenantName: text('tenant_name').notNull(),
  // Null only on a synthetic load-test request (SPEC-7-10, migration 1402); a CHECK keeps real ones whole.
  requestedBy: uuid('requested_by'),
  requestedAt: timestamp('requested_at', { withTimezone: true, mode: 'string' })
    .defaultNow()
    .notNull(),
  backupRunId: uuid('backup_run_id'),
  exportReadyAt: timestamp('export_ready_at', { withTimezone: true, mode: 'string' }),
  recordingsWaiverNotedAt: timestamp('recordings_waiver_noted_at', {
    withTimezone: true,
    mode: 'string'
  }).notNull(),
  recordingsWaiverNote: text('recordings_waiver_note').notNull(),
  status: text().default('requested').notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'string' }),
  rowCounts: jsonb('row_counts'),
  errorCode: text('error_code'),
  step: integer().default(0).notNull(),
  synthetic: boolean().default(false).notNull()
});

/**
 * SPEC-7-10: one row per load-test run on staging or a local database. Metrics only, no client data,
 * so no tenant_id (the platform exception OQ-7-12). RLS is forced with a policy for kynetic_rollup only.
 */
export const scaleTestRuns = pgTable(
  'scale_test_runs',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    runAt: timestamp('run_at', { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    gitSha: text('git_sha').notNull(),
    environment: text().notNull(),
    tenantCount: integer('tenant_count').notNull(),
    scenario: text().notNull(),
    durationSeconds: integer('duration_seconds').notNull(),
    results: jsonb().notNull(),
    passed: boolean().notNull(),
    notes: text()
  },
  (table) => [index('scale_test_runs_run_at_idx').on(table.runAt.desc())]
);
