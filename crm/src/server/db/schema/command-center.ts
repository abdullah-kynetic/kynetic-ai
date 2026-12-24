import {
  date,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
  boolean
} from 'drizzle-orm/pg-core';
import { agencyWorkspaces } from './agency';
import { users } from './baseline';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/** Repeating task rules. A template fills a period at its start; see server/command-center/periods.ts. */
export const ccTaskTemplates = pgTable('cc_task_templates', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
  title: text().notNull(),
  notes: text().notNull().default(''),
  priority: text().notNull().default('normal'),
  ownerKind: text('owner_kind').notNull().default('me'),
  ownerAgent: text('owner_agent'),
  linkKind: text('link_kind'),
  linkId: uuid('link_id'),
  linkLabel: text('link_label'),
  cadence: text().notNull(),
  weekdays: smallint().array().notNull().default([]),
  monthDay: smallint('month_day'),
  active: boolean().notNull().default(true),
  createdOn: date('created_on').notNull(),
  lastPeriodStart: date('last_period_start'),
  createdByKind: text('created_by_kind').notNull(),
  createdByLabel: text('created_by_label').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at')
});

export const ccTasks = pgTable('cc_tasks', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
  title: text().notNull(),
  notes: text().notNull().default(''),
  horizon: text().notNull(),
  dueOn: date('due_on'),
  priority: text().notNull().default('normal'),
  ownerKind: text('owner_kind').notNull().default('me'),
  ownerAgent: text('owner_agent'),
  linkKind: text('link_kind'),
  linkId: uuid('link_id'),
  linkLabel: text('link_label'),
  status: text().notNull().default('open'),
  doneAt: ts('done_at'),
  doneByLabel: text('done_by_label'),
  sortOrder: integer('sort_order').notNull().default(0),
  templateId: uuid('template_id'),
  createdByKind: text('created_by_kind').notNull(),
  createdByLabel: text('created_by_label').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  deletedAt: ts('deleted_at')
});

/** One token per agent, tasks scope only. Only the sha256 of the secret is stored. */
export const ccAgentTokens = pgTable('cc_agent_tokens', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
  agentName: text('agent_name').notNull(),
  prefix: text().notNull(),
  keyHash: text('key_hash').notNull(),
  scopes: text().array().notNull().default(['tasks']),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastUsedAt: ts('last_used_at'),
  revokedAt: ts('revoked_at')
});

/** Append-only log of every change, with who made it. */
export const ccTaskEvents = pgTable('cc_task_events', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' }),
  taskId: uuid('task_id'),
  templateId: uuid('template_id'),
  action: text().notNull(),
  actorKind: text('actor_kind').notNull(),
  actorLabel: text('actor_label').notNull(),
  actorAgentId: uuid('actor_agent_id'),
  actorUserId: uuid('actor_user_id'),
  before: jsonb(),
  after: jsonb(),
  at: ts('at').notNull().defaultNow()
});
