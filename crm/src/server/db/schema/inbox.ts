import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, pgView, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

/** SPEC-1-07 inbox state. A thread is (tenant, contact) or (tenant, unknown number); the view is raw SQL. */
export const threadAssignments = pgTable(
  'thread_assignments',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    contactId: uuid('contact_id'),
    counterpartE164: text('counterpart_e164'),
    assigneeUserId: uuid('assignee_user_id'),
    status: text().notNull().default('open'),
    snoozedUntil: timestamp('snoozed_until', {
      withTimezone: true,
      mode: 'string'
    }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  () => [
    check(
      'thread_assignments_key_chk',
      sql`(contact_id IS NOT NULL) <> (counterpart_e164 IS NOT NULL)`
    )
  ]
);

export const messageTemplates = pgTable('message_templates', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  name: text().notNull(),
  body: text().notNull(),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  archivedAt: timestamp('archived_at', { withTimezone: true, mode: 'string' })
});
