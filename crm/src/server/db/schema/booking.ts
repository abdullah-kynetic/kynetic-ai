import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';

// Migrations 1140 to 1143 (SPEC-2-01, 2-03, 2-06, 2-10). Constraints live in the SQL migrations.
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const resources = pgTable('resources', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  kind: text().notNull().default('calendar'),
  name: text().notNull(),
  userId: uuid('user_id'),
  timezone: text(),
  active: boolean().notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const services = pgTable('services', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  slug: text().notNull(),
  name: text().notNull(),
  description: text(),
  durationMinutes: integer('duration_minutes').notNull(),
  bufferBeforeMinutes: integer('buffer_before_minutes').notNull().default(0),
  bufferAfterMinutes: integer('buffer_after_minutes').notNull().default(0),
  slotStepMinutes: integer('slot_step_minutes').notNull().default(15),
  minNoticeMinutes: integer('min_notice_minutes').notNull().default(120),
  maxHorizonDays: integer('max_horizon_days').notNull().default(60),
  public: boolean().notNull().default(false),
  active: boolean().notNull().default(true),
  intakeQuestions: jsonb('intake_questions').notNull().default([]),
  sort: integer().notNull().default(0),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const serviceResources = pgTable(
  'service_resources',
  {
    tenantId: uuid('tenant_id').notNull(),
    serviceId: uuid('service_id').notNull(),
    resourceId: uuid('resource_id').notNull()
  },
  (t) => [primaryKey({ columns: [t.serviceId, t.resourceId] })]
);

export const availabilityRules = pgTable(
  'availability_rules',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id').notNull(),
    resourceId: uuid('resource_id').notNull(),
    weekday: smallint().notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    effectiveFrom: date('effective_from', { mode: 'string' }),
    effectiveTo: date('effective_to', { mode: 'string' }),
    createdAt: ts('created_at').notNull().defaultNow()
  },
  (t) => [index('availability_rules_idx').on(t.tenantId, t.resourceId, t.weekday)]
);

export const availabilityExceptions = pgTable('availability_exceptions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  resourceId: uuid('resource_id'),
  onDate: date('on_date', { mode: 'string' }).notNull(),
  kind: text().notNull(),
  startTime: time('start_time'),
  endTime: time('end_time'),
  reason: text(),
  source: text().notNull().default('manual')
});

export const bookingReminderSettings = pgTable('booking_reminder_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  confirmationEnabled: boolean('confirmation_enabled').notNull().default(true),
  offsetsMinutes: integer('offsets_minutes').array().notNull().default([1440, 120]),
  channelPreference: text('channel_preference').notNull().default('sms_then_email'),
  templates: jsonb().notNull().default({}),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const appointmentReminders = pgTable('appointment_reminders', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  kind: text().notNull(),
  dueAt: ts('due_at').notNull(),
  status: text().notNull().default('pending'),
  skipReason: text('skip_reason'),
  channel: text(),
  messageId: uuid('message_id'),
  attempts: integer().notNull().default(0),
  sentAt: ts('sent_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const bookingLinks = pgTable('booking_links', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  purpose: text().notNull().default('manage'),
  serviceId: uuid('service_id'),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull(),
  lastUsedAt: ts('last_used_at'),
  useCount: integer('use_count').notNull().default(0),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const bookingFollowupSettings = pgTable('booking_followup_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  rebookEnabled: boolean('rebook_enabled').notNull().default(false),
  rebookDelayMinutes: integer('rebook_delay_minutes').notNull().default(60),
  rebookTemplate: text('rebook_template'),
  autoCloseEnabled: boolean('auto_close_enabled').notNull().default(false),
  autoCloseGraceMinutes: integer('auto_close_grace_minutes').notNull().default(120),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const tenantHosts = pgTable('tenant_hosts', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  hostname: text().notNull(),
  status: text().notNull().default('pending_dns'),
  verifyToken: text('verify_token').notNull(),
  purpose: text().notNull().default('public_pages'),
  isCanonical: boolean('is_canonical').notNull().default(false),
  // SPEC-7-05 (migration 1381)
  redirectToCanonical: boolean('redirect_to_canonical').notNull().default(false),
  activatedAt: ts('activated_at'),
  statusChangedAt: ts('status_changed_at').notNull().defaultNow(),
  verifiedAt: ts('verified_at'),
  lastCheckedAt: ts('last_checked_at'),
  lastErrorCode: text('last_error_code'),
  removedAt: ts('removed_at'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const bookingPageSettings = pgTable('booking_page_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  headline: text(),
  intro: text(),
  confirmationText: text('confirmation_text'),
  showPhone: boolean('show_phone').notNull().default(true),
  requirePhone: boolean('require_phone').notNull().default(false),
  smsConsentText: text('sms_consent_text').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const bookingSubmissions = pgTable('booking_submissions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  contactId: uuid('contact_id'),
  appointmentId: uuid('appointment_id'),
  ipHash: text('ip_hash'),
  userAgentHash: text('user_agent_hash'),
  outcome: text().notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});

// Migration 1310 (SPEC-2-05, busy-time half). Tokens live in tenant_secrets, never here.
export const externalCalendarConnections = pgTable('external_calendar_connections', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  userId: uuid('user_id'),
  resourceId: uuid('resource_id').notNull(),
  provider: text().notNull(),
  accountEmail: text('account_email'),
  calendarId: text('calendar_id').notNull(),
  status: text().notNull().default('active'),
  syncToken: text('sync_token'),
  channelId: text('channel_id'),
  channelExpiresAt: ts('channel_expires_at'),
  lastSyncedAt: ts('last_synced_at'),
  lastError: text('last_error'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const externalBusyBlocks = pgTable('external_busy_blocks', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  connectionId: uuid('connection_id').notNull(),
  externalEventId: text('external_event_id').notNull(),
  startsAt: ts('starts_at').notNull(),
  endsAt: ts('ends_at').notNull(),
  transparency: text().notNull().default('opaque'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

// SPEC-ER-01 estimate reminders (migration 1580).
export const estimateReminderSettings = pgTable('estimate_reminder_settings', {
  tenantId: uuid('tenant_id').primaryKey(),
  enabled: boolean().notNull().default(false),
  serviceIds: uuid('service_ids').array().notNull().default([]),
  offsetsMinutes: integer('offsets_minutes').array().notNull().default([1440, 120]),
  channelPreference: text('channel_preference').notNull().default('sms_then_email'),
  prepNote: text('prep_note'),
  updatedAt: ts('updated_at').notNull().defaultNow()
});

export const estimateReminders = pgTable('estimate_reminders', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  dueAt: ts('due_at').notNull(),
  status: text().notNull().default('pending'),
  skipReason: text('skip_reason'),
  channel: text(),
  messageId: uuid('message_id'),
  attempts: integer().notNull().default(0),
  sentAt: ts('sent_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow()
});
