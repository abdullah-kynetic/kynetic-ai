import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  boolean,
  unique,
  uuid
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { tenants } from './baseline';

// SPEC-SEO. Full SEO tracking. Tenant tables with forced RLS (migration 1560). Nothing here is sent.
const created = () =>
  timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow();

export const seoChecklistItems = pgTable(
  'seo_checklist_items',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    itemKey: text('item_key').notNull(),
    category: text().notNull(),
    title: text().notNull(),
    status: text().notNull().default('todo'),
    notes: text().notNull().default(''),
    doneAt: timestamp('done_at', { withTimezone: true, mode: 'string' }),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: created(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    unique('seo_checklist_items_tenant_id_item_key_key').on(t.tenantId, t.itemKey),
    unique('seo_checklist_items_tenant_id_id_key').on(t.tenantId, t.id)
  ]
);

export const seoKeywords = pgTable(
  'seo_keywords',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    keyword: text().notNull(),
    location: text().notNull().default(''),
    active: boolean().notNull().default(true),
    createdAt: created()
  },
  (t) => [
    unique('seo_keywords_tenant_id_keyword_location_key').on(t.tenantId, t.keyword, t.location),
    unique('seo_keywords_tenant_id_id_key').on(t.tenantId, t.id)
  ]
);

export const seoRankSnapshots = pgTable(
  'seo_rank_snapshots',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    keywordId: uuid('keyword_id').notNull(),
    capturedOn: date('captured_on').notNull(),
    position: integer(),
    source: text().notNull(),
    createdAt: created()
  },
  (t) => [
    unique('seo_rank_snapshots_tenant_id_keyword_id_captured_on_key').on(
      t.tenantId,
      t.keywordId,
      t.capturedOn
    ),
    index('seo_rank_snapshots_tenant_idx').on(t.tenantId, t.capturedOn)
  ]
);

export const seoCitations = pgTable(
  'seo_citations',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    directory: text().notNull(),
    status: text().notNull(),
    checkedOn: date('checked_on').notNull(),
    source: text().notNull()
  },
  (t) => [unique('seo_citations_tenant_id_directory_key').on(t.tenantId, t.directory)]
);

export const seoReports = pgTable(
  'seo_reports',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id),
    periodStart: date('period_start').notNull(),
    status: text().notNull().default('draft'),
    summary: jsonb().notNull(),
    generatedAt: timestamp('generated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true, mode: 'string' })
  },
  (t) => [
    unique('seo_reports_tenant_id_period_start_key').on(t.tenantId, t.periodStart),
    check('seo_reports_reviewed_check', sql`(status = 'reviewed') = (reviewed_at IS NOT NULL)`)
  ]
);
