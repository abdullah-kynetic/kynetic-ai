import { boolean, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

/** SPEC-S4-A2: inbound AI receptionist. Settings, call log and transcript, all tenant data. */
export const receptionistSettings = pgTable('receptionist_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  enabled: boolean().notNull().default(false),
  answerMode: text('answer_mode').notNull().default('after_hours_only'),
  greeting: text().notNull(),
  maySay: text('may_say'),
  handoffNumberE164: text('handoff_number_e164'),
  escalationKeywords: text('escalation_keywords').array().notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow()
});

export const receptionistCalls = pgTable('receptionist_calls', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  providerCallId: text('provider_call_id').notNull(),
  callerE164: text('caller_e164'),
  contactId: uuid('contact_id'),
  startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }).notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
  outcome: text().notNull(),
  handoffReason: text('handoff_reason'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true, mode: 'string' }),
  reviewedBy: uuid('reviewed_by'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow()
});

export const receptionistTranscriptLines = pgTable('receptionist_transcript_lines', {
  id: uuid().defaultRandom().primaryKey().notNull(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  callId: uuid('call_id').notNull(),
  seq: integer().notNull(),
  speaker: text().notNull(),
  body: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow()
});
