import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { tenants } from './baseline';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/** SPEC-1-AUTO (migration 1130). One row per tenant; a missing row means every default, everything off. */
export const tenantAutonomySettings = pgTable('tenant_autonomy_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  aiTextEnabled: boolean('ai_text_enabled').notNull().default(false),
  aiCallEnabled: boolean('ai_call_enabled').notNull().default(false),
  eligibleOrigins: text('eligible_origins').array().notNull(),
  maxAiTextsPerLeadDay: integer('max_ai_texts_per_lead_day').notNull().default(2),
  maxAiTextsPerLeadWeek: integer('max_ai_texts_per_lead_week').notNull().default(4),
  maxAiCallsPerLeadDay: integer('max_ai_calls_per_lead_day').notNull().default(1),
  maxAiCallsPerLeadWeek: integer('max_ai_calls_per_lead_week').notNull().default(3),
  maxAiContactsPerDay: integer('max_ai_contacts_per_day').notNull().default(25),
  clearRefusalEndsAiContact: boolean('clear_refusal_ends_ai_contact').notNull().default(true),
  discloseAi: boolean('disclose_ai').notNull().default(true),
  handoffTopics: text('handoff_topics').array().notNull(),
  humanLineE164: text('human_line_e164'),
  allowedClaims: jsonb('allowed_claims').notNull().default({}),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

/** SPEC-1-09 (migration 1131). The tenant may narrow the 8 AM to 9 PM window, never widen it. */
export const tenantQuietHours = pgTable('tenant_quiet_hours', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  quietStartMinute: integer('quiet_start_minute').notNull(),
  quietEndMinute: integer('quiet_end_minute').notNull(),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

/** SPEC-1-09: a text blocked only by quiet hours, released at the next open time. */
export const heldSends = pgTable('held_sends', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  contactId: uuid('contact_id').notNull(),
  channel: text().notNull().default('sms'),
  module: text().notNull(),
  purpose: text(),
  body: text().notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  releaseAt: ts('release_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
  status: text().notNull().default('held'),
  reason: text(),
  createdAt: ts('created_at').notNull().defaultNow()
});

/** SPEC-1-08 (migration 1132). */
export const tenantMissedCallSettings = pgTable('tenant_missed_call_settings', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  enabled: boolean().notNull().default(false),
  body: text(),
  delaySeconds: integer('delay_seconds').notNull().default(5),
  windowMinutes: integer('window_minutes').notNull().default(240),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const missedCallTextbacks = pgTable('missed_call_textbacks', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  callId: uuid('call_id').notNull(),
  callerE164: text('caller_e164').notNull(),
  contactId: uuid('contact_id'),
  windowStart: ts('window_start').notNull(),
  status: text().notNull(),
  skipReason: text('skip_reason'),
  messageId: uuid('message_id'),
  scheduledFor: ts('scheduled_for').notNull(),
  /** Why the text is held (migration 1630), for example `quiet_hours`. */
  holdReason: text('hold_reason'),
  /** What the caller chose at the start: keep going by text, leave a message, or talk to the team. */
  callerChoice: text('caller_choice'),
  /** True when a person must look at this call, for example an unknown line type. */
  flaggedForPerson: boolean('flagged_for_person').notNull().default(false),
  /** Short in-app summary for the owner. Never sent by email or text. */
  ownerSummary: text('owner_summary'),
  ownerSummaryAt: ts('owner_summary_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

/** SPEC-1-10 (migration 1133). Recording stays off until counsel answers (DN-09). */
export const tenantRecordingPolicy = pgTable('tenant_recording_policy', {
  tenantId: uuid('tenant_id')
    .primaryKey()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  recordingEnabled: boolean('recording_enabled').notNull().default(false),
  disclosureText: text('disclosure_text').notNull(),
  disclosureVersion: text('disclosure_version').notNull(),
  playDisclosureEveryCall: boolean('play_disclosure_every_call').notNull().default(true),
  twoPartyMode: text('two_party_mode').notNull().default('disclose_all'),
  recordingRetentionDays: integer('recording_retention_days').notNull().default(30),
  updatedBy: uuid('updated_by'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const tenantRecordingPolicyHistory = pgTable('tenant_recording_policy_history', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'restrict' }),
  disclosureVersion: text('disclosure_version').notNull(),
  disclosureText: text('disclosure_text').notNull(),
  recordingEnabled: boolean('recording_enabled').notNull(),
  twoPartyMode: text('two_party_mode').notNull(),
  recordingRetentionDays: integer('recording_retention_days').notNull(),
  changedBy: uuid('changed_by'),
  changedAt: ts('changed_at').notNull().defaultNow()
});
