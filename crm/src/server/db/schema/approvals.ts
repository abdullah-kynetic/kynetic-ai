import { index, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tenants } from './baseline';

/** SPEC-4-08: a human checkpoint. Authorizes content, never delivery. */
export const approvals = pgTable(
  'approvals',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'restrict' }),
    kind: text().notNull(),
    subjectType: text('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    runId: uuid('run_id'),
    agentRunId: uuid('agent_run_id'),
    llmAuditId: uuid('llm_audit_id'),
    summary: text().notNull(),
    payload: jsonb(),
    requiredRole: text('required_role').notNull().default('owner'),
    status: text().notNull().default('pending'),
    decidedBy: uuid('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true, mode: 'string' }),
    decisionNote: text('decision_note'),
    editedPayload: jsonb('edited_payload'),
    remindedAt: timestamp('reminded_at', { withTimezone: true, mode: 'string' }),
    expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .default(sql`now() + interval '72 hours'`),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [index('approvals_tenant_status_idx').on(t.tenantId, t.status, sql`${t.createdAt} desc`)]
);
