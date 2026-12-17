import {
  bigint,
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
  requestedBy: uuid('requested_by').notNull(),
  requestedAt: timestamp('requested_at', { withTimezone: true, mode: 'string' })
    .defaultNow()
    .notNull(),
  backupRunId: uuid('backup_run_id').notNull(),
  exportReadyAt: timestamp('export_ready_at', { withTimezone: true, mode: 'string' }).notNull(),
  recordingsWaiverNotedAt: timestamp('recordings_waiver_noted_at', {
    withTimezone: true,
    mode: 'string'
  }).notNull(),
  recordingsWaiverNote: text('recordings_waiver_note').notNull(),
  status: text().default('requested').notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true, mode: 'string' }),
  rowCounts: jsonb('row_counts'),
  errorCode: text('error_code'),
  step: integer().default(0).notNull()
});
