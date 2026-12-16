import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

// M4-09 (F-30, F-35): addresses that bounced or complained. RLS lives in migration 0019.
export const emailSuppressions = pgTable(
  'email_suppressions',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    address: text().notNull(),
    reason: text().notNull(),
    providerMessageId: text('provider_message_id'),
    // SPEC-6-04 (migration 1241)
    scope: text().default('all').notNull(),
    source: text().default('provider').notNull(),
    broadcastId: uuid('broadcast_id'),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_suppressions_tenant_id_fkey'
    }).onDelete('restrict'),
    unique('email_suppressions_tenant_id_address_key').on(t.tenantId, t.address),
    check('email_suppressions_address_check', sql`address = lower(address)`),
    check(
      'email_suppressions_reason_check',
      sql`reason IN ('bounced','complained','unsubscribed','manual','invalid')`
    )
  ]
);

// SPEC-6-04: soft bounce log; three in 30 days promote to a suppression.
export const emailSoftBounces = pgTable(
  'email_soft_bounces',
  {
    id: uuid().defaultRandom().primaryKey().notNull(),
    tenantId: uuid('tenant_id').notNull(),
    address: text().notNull(),
    providerMessageId: text('provider_message_id'),
    code: text(),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'string' })
      .defaultNow()
      .notNull()
  },
  (t) => [
    foreignKey({
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
      name: 'email_soft_bounces_tenant_id_fkey'
    }).onDelete('restrict'),
    index('email_soft_bounces_lookup_idx').on(t.tenantId, t.address, t.occurredAt),
    check('email_soft_bounces_address_check', sql`address = lower(address)`)
  ]
);
