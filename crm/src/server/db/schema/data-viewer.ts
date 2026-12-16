import { jsonb, pgTable, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

/** SPEC-O3 saved views for the data viewer: a per-user preference, not business data. */
export const dataViewerViews = pgTable(
  'data_viewer_views',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    userId: uuid('user_id').notNull(),
    tableName: text('table_name').notNull(),
    name: text().notNull(),
    config: jsonb().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique('data_viewer_views_tenant_id_user_id_table_name_name_key').on(
      t.tenantId,
      t.userId,
      t.tableName,
      t.name
    )
  ]
);
