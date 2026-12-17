import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tenants } from './baseline';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/** SPEC-4-07: one bounded model loop for one agent recipe. */
export const agentRuns = pgTable(
  'agent_runs',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    runId: uuid('run_id'),
    correlationId: uuid('correlation_id'),
    recipeKey: text('recipe_key').notNull(),
    recipeVersion: integer('recipe_version').notNull(),
    promptHash: text('prompt_hash').notNull(),
    status: text().notNull().default('running'),
    inputs: jsonb().notNull(),
    output: jsonb(),
    stepsUsed: integer('steps_used').notNull().default(0),
    maxSteps: integer('max_steps').notNull(),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    costMicros: bigint('cost_micros', { mode: 'number' }).notNull().default(0),
    requestedBy: uuid('requested_by'),
    idempotencyKey: text('idempotency_key'),
    startedAt: ts('started_at').notNull().defaultNow(),
    endedAt: ts('ended_at'),
    errorCode: text('error_code')
  },
  (t) => [index('agent_runs_tenant_started_idx').on(t.tenantId, sql`${t.startedAt} desc`)]
);

/** SPEC-4-07: append-only steps of an agent run. Payloads are redacted summaries. */
export const agentSteps = pgTable(
  'agent_steps',
  {
    id: uuid().defaultRandom().primaryKey(),
    agentRunId: uuid('agent_run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    seq: integer().notNull(),
    kind: text().notNull(),
    toolSlug: text('tool_slug'),
    input: jsonb(),
    output: jsonb(),
    llmUsageId: uuid('llm_usage_id'),
    llmAuditId: uuid('llm_audit_id'),
    status: text().notNull(),
    reason: text(),
    createdAt: ts('created_at').notNull().defaultNow()
  },
  (t) => [
    unique('agent_steps_agent_run_id_seq_key').on(t.agentRunId, t.seq),
    index('agent_steps_tenant_run_idx').on(t.tenantId, t.agentRunId, t.seq)
  ]
);

/** SPEC-4-09: one eval run of a recipe version against its fixed synthetic set. Platform table. */
export const evalReports = pgTable('eval_reports', {
  id: uuid().defaultRandom().primaryKey(),
  recipeKey: text('recipe_key').notNull(),
  recipeVersion: integer('recipe_version').notNull(),
  model: text().notNull(),
  promptHash: text('prompt_hash').notNull(),
  setVersion: integer('set_version').notNull(),
  total: integer().notNull(),
  passed: integer().notNull(),
  rate: numeric({ precision: 5, scale: 4 }).notNull(),
  threshold: numeric({ precision: 5, scale: 4 }).notNull(),
  passedThreshold: boolean('passed_threshold').notNull(),
  status: text().notNull().default('complete'),
  results: jsonb().notNull(),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow()
});

/** SPEC-4-09: a person approved a recipe version on a passing report. Revocation is immediate. */
export const recipeApprovals = pgTable('recipe_approvals', {
  id: uuid().defaultRandom().primaryKey(),
  recipeKey: text('recipe_key').notNull(),
  recipeVersion: integer('recipe_version').notNull(),
  evalReportId: uuid('eval_report_id')
    .notNull()
    .references(() => evalReports.id, { onDelete: 'restrict' }),
  approvedBy: uuid('approved_by').notNull(),
  approvedAt: ts('approved_at').notNull().defaultNow(),
  revokedBy: uuid('revoked_by'),
  revokedAt: ts('revoked_at')
});
