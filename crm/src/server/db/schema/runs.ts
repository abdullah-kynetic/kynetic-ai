import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

/** SPEC-O1 run recorder. Index and trace on top of domain tables; written only by withRun. */
export const runs = pgTable(
  'runs',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    kind: text().notNull(),
    source: text().notNull(),
    triggerRef: text('trigger_ref'),
    externalRef: text('external_ref'),
    status: text().notNull().default('running'),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    parentRunId: uuid('parent_run_id'),
    correlationId: uuid('correlation_id').notNull(),
    entityType: text('entity_type'),
    entityId: uuid('entity_id'),
    costCents: integer('cost_cents').notNull().default(0),
    attempt: integer().notNull().default(1),
    error: text(),
    replayable: boolean().notNull().default(false),
    clientSafe: boolean('client_safe').notNull().default(false),
    // SPEC-4-S1-04 (migration 1193)
    recipeKey: text('recipe_key'),
    settingsVersion: integer('settings_version')
  },
  (t) => [
    index('runs_correlation_idx').on(t.correlationId),
    index('runs_tenant_started_idx').on(t.tenantId, sql`${t.startedAt} desc`)
  ]
);

export const runSteps = pgTable(
  'run_steps',
  {
    id: uuid().defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'restrict' }),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    seq: integer().notNull(),
    name: text().notNull(),
    status: text().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    attempt: integer().notNull().default(1),
    input: jsonb(),
    output: jsonb(),
    error: text(),
    payloadDroppedAt: timestamp('payload_dropped_at', { withTimezone: true, mode: 'string' })
  },
  (t) => [unique('run_steps_run_id_attempt_seq_key').on(t.runId, t.attempt, t.seq)]
);

export const runLinks = pgTable(
  'run_links',
  {
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'restrict' }),
    tenantId: uuid('tenant_id').references(() => tenants.id, { onDelete: 'restrict' }),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id').notNull(),
    relation: text().notNull()
  },
  (t) => [primaryKey({ columns: [t.runId, t.entityType, t.entityId, t.relation] })]
);

/** SPEC-4-S1-02: one row per push of an event to a client's n8n. No payload is stored. */
export const eventHookDeliveries = pgTable(
  'event_hook_deliveries',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    eventId: uuid('event_id').notNull(),
    eventName: text('event_name').notNull(),
    subscriber: text().notNull(),
    attempt: integer().notNull().default(1),
    status: text().notNull(),
    httpStatus: integer('http_status'),
    skipReason: text('skip_reason'),
    runId: uuid('run_id'),
    /** T4-A2: the envelope of a failed attempt (ids only), kept so an admin can replay it. */
    envelope: jsonb(),
    replayedAt: timestamp('replayed_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('event_hook_deliveries_tenant_idx').on(t.tenantId, sql`${t.createdAt} desc`),
    index('event_hook_deliveries_event_idx').on(t.tenantId, t.eventId)
  ]
);
