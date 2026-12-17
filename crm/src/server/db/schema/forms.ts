import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Migrations 1220 to 1223 (SPEC-5-01, 5-02, 5-03). Constraints, triggers and RLS live in the SQL.
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const forms = pgTable('forms', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  slug: text().notNull(),
  name: text().notNull(),
  kind: text().notNull().default('lead'),
  status: text().notNull().default('draft'),
  publishedVersionId: uuid('published_version_id'),
  successMessage: text('success_message').notNull(),
  redirectUrl: text('redirect_url'),
  allowedEmbedOrigins: text('allowed_embed_origins').array().notNull().default([]),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  archivedAt: ts('archived_at')
});

export const formVersions = pgTable('form_versions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  formId: uuid('form_id').notNull(),
  version: integer().notNull(),
  definition: jsonb().notNull(),
  definitionSha256: text('definition_sha256'),
  consentWordingIds: uuid('consent_wording_ids').array().notNull().default([]),
  publishedAt: ts('published_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const consentWordings = pgTable('consent_wordings', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  key: text().notNull(),
  version: integer().notNull(),
  channel: text().notNull(),
  text: text().notNull(),
  textSha256: text('text_sha256').notNull().default(''),
  requiredElements: jsonb('required_elements').notNull().default({}),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const formSubmissions = pgTable('form_submissions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  formId: uuid('form_id').notNull(),
  formVersionId: uuid('form_version_id').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  status: text().notNull().default('received'),
  values: jsonb().notNull(),
  consentSnapshot: jsonb('consent_snapshot').notNull().default([]),
  attribution: jsonb().notNull().default({}),
  ip: text(),
  userAgent: text('user_agent'),
  fileIds: uuid('file_ids').array().notNull().default([]),
  webhookEventId: uuid('webhook_event_id'),
  contactId: uuid('contact_id'),
  dealId: uuid('deal_id'),
  errorCode: text('error_code'),
  createdAt: ts('created_at').notNull().defaultNow(),
  processedAt: ts('processed_at')
});

// Migration 1390 (SPEC-5-06). storage_key and original_name are null only on a purged tombstone.
export const formFiles = pgTable('form_files', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  formId: uuid('form_id').notNull(),
  submissionId: uuid('submission_id'),
  contactId: uuid('contact_id'),
  fieldKey: text('field_key').notNull(),
  storageKey: text('storage_key'),
  originalName: text('original_name'),
  detectedType: text('detected_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  sha256: text().notNull(),
  scanStatus: text('scan_status').notNull().default('pending'),
  scannedAt: ts('scanned_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  purgeAfter: ts('purge_after').notNull(),
  purgedAt: ts('purged_at')
});
