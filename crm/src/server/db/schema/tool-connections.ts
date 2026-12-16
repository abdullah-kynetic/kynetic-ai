import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants, users } from './baseline';

/** One row per client and toolkit (migration 1205). Ids and status only; Composio holds the tokens. */
export const clientToolConnections = pgTable(
  'client_tool_connections',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    composioUserId: text('composio_user_id').notNull(),
    toolkit: text().notNull(),
    connectedAccountId: text('connected_account_id'),
    status: text().default('pending').notNull(),
    lastError: text('last_error'),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    unique('client_tool_connections_tenant_id_toolkit_key').on(t.tenantId, t.toolkit),
    unique('client_tool_connections_composio_user_id_toolkit_key').on(t.composioUserId, t.toolkit),
    check(
      'client_tool_connections_status_check',
      sql`${t.status} IN ('pending', 'active', 'needs_reconnect', 'revoked', 'failed')`
    )
  ]
);

export const clientAllowedTools = pgTable(
  'client_allowed_tools',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    toolkit: text().notNull(),
    toolSlug: text('tool_slug').notNull(),
    access: text().notNull(),
    enabled: boolean().default(false).notNull(),
    enabledBy: uuid('enabled_by').references(() => users.id, { onDelete: 'set null' }),
    enabledAt: timestamp('enabled_at', { withTimezone: true, mode: 'string' }),
    version: integer().default(1).notNull()
  },
  (t) => [
    unique('client_allowed_tools_tenant_id_tool_slug_key').on(t.tenantId, t.toolSlug),
    check('client_allowed_tools_access_check', sql`${t.access} IN ('read', 'write')`)
  ]
);

/** Platform-level review of each tool. A tool with no row counts as 'send' and is blocked. */
export const toolCatalogSnapshot = pgTable(
  'tool_catalog_snapshot',
  {
    toolSlug: text('tool_slug').primaryKey().notNull(),
    toolkit: text().notNull(),
    accessClass: text('access_class').notNull(),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    composioVersion: text('composio_version')
  },
  (t) => [
    check(
      'tool_catalog_snapshot_access_class_check',
      sql`${t.accessClass} IN ('read', 'write', 'send')`
    )
  ]
);

export const toolCallUsage = pgTable(
  'tool_call_usage',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    day: date({ mode: 'string' }).notNull(),
    calls: integer().default(0).notNull()
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.day] })]
);
