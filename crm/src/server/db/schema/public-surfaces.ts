import {
  boolean,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';

// Migrations 1230 to 1232 (SPEC-5-04, 5-05, 5-07). Constraints, triggers, functions and RLS live in the SQL.
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const surveyTemplates = pgTable('survey_templates', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  name: text().notNull(),
  status: text().notNull().default('draft'),
  publishedVersionId: uuid('published_version_id'),
  createdAt: ts('created_at').notNull().defaultNow(),
  archivedAt: ts('archived_at')
});

export const surveyTemplateVersions = pgTable('survey_template_versions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  templateId: uuid('template_id').notNull(),
  version: integer().notNull(),
  questions: jsonb().notNull(),
  thankYouText: text('thank_you_text').notNull(),
  reviewUrl: text('review_url'),
  publishedAt: ts('published_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const surveyInvitations = pgTable('survey_invitations', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  templateVersionId: uuid('template_version_id').notNull(),
  contactId: uuid('contact_id').notNull(),
  dealId: uuid('deal_id'),
  jobRef: text('job_ref'),
  tokenHash: text('token_hash').notNull(),
  expiresAt: ts('expires_at').notNull().defaultNow(),
  usedAt: ts('used_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const surveyResponses = pgTable('survey_responses', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  invitationId: uuid('invitation_id').notNull(),
  contactId: uuid('contact_id').notNull(),
  dealId: uuid('deal_id'),
  templateVersionId: uuid('template_version_id').notNull(),
  completedAt: ts('completed_at').notNull().defaultNow(),
  ip: text(),
  scoreSummary: smallint('score_summary')
});

export const surveyAnswers = pgTable('survey_answers', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  responseId: uuid('response_id').notNull(),
  questionKey: text('question_key').notNull(),
  valueInt: integer('value_int'),
  valueText: text('value_text')
});

export const landingPages = pgTable('landing_pages', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  slug: text().notNull(),
  name: text().notNull(),
  templateKey: text('template_key').notNull(),
  status: text().notNull().default('draft'),
  publishedVersionId: uuid('published_version_id'),
  seoTitle: text('seo_title'),
  seoDescription: text('seo_description'),
  noindex: boolean().notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  archivedAt: ts('archived_at')
});

export const landingPageVersions = pgTable('landing_page_versions', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  pageId: uuid('page_id').notNull(),
  version: integer().notNull(),
  blocks: jsonb().notNull(),
  blocksSha256: text('blocks_sha256'),
  publishedAt: ts('published_at'),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const pageAssets = pgTable('page_assets', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  pageId: uuid('page_id').notNull(),
  storageKey: text('storage_key').notNull(),
  detectedType: text('detected_type').notNull(),
  width: integer().notNull(),
  height: integer().notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  altText: text('alt_text').notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const pageCheckResults = pgTable('page_check_results', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  surfaceKind: text('surface_kind').notNull(),
  surfaceId: uuid('surface_id').notNull(),
  versionId: uuid('version_id').notNull(),
  check: text().notNull(),
  status: text().notNull(),
  detail: jsonb().notNull().default({}),
  checkedAt: ts('checked_at').notNull().defaultNow()
});

export const pageCheckWaivers = pgTable('page_check_waivers', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  surfaceKind: text('surface_kind').notNull(),
  surfaceId: uuid('surface_id').notNull(),
  check: text().notNull(),
  reason: text().notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdBy: uuid('created_by').notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});
