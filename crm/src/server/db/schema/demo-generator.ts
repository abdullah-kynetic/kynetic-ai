import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';

// Demo generator tables. Platform-level: no tenant_id and no tenants row, so a demo client can never be
// listed with, billed with or reported with a real client (migration 1630).
export const demoClients = pgTable('demo_clients', {
  id: uuid().primaryKey().defaultRandom(),
  slug: text().notNull().unique(),
  shareToken: text('share_token').notNull(),
  businessName: text('business_name').notNull(),
  websiteUrl: text('website_url').notNull(),
  metro: text().notNull(),
  prospectId: uuid('prospect_id'),
  customValues: jsonb('custom_values').$type<Record<string, unknown>>().notNull().default({}),
  mainProblem: text('main_problem').notNull(),
  secondProblem: text('second_problem'),
  systems: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  status: text().notNull().default('draft'),
  expiresAt: timestamp('expires_at', { withTimezone: true, mode: 'string' }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true, mode: 'string' }),
  buildBrief: text('build_brief').notNull().default(''),
  buildLog: text('build_log').notNull().default(''),
  outputs: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  isSample: boolean('is_sample').notNull().default(false),
  problemCard: jsonb('problem_card').$type<Record<string, unknown>>().notNull().default({}),
  batchNumber: integer('batch_number'),
  scanRank: integer('scan_rank'),
  brandConfidence: text('brand_confidence'),
  brandReason: text('brand_reason'),
  loomUrl: text('loom_url'),
  notes: text(),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow()
});

export const demoViews = pgTable(
  'demo_views',
  {
    id: uuid().primaryKey().defaultRandom(),
    demoId: uuid('demo_id')
      .notNull()
      .references(() => demoClients.id, { onDelete: 'cascade' }),
    viewedAt: timestamp('viewed_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
    module: text().notNull(),
    device: text().notNull()
  },
  (t) => [index('demo_views_demo_idx').on(t.demoId, t.viewedAt)]
);

export const demoBuildJobs = pgTable(
  'demo_build_jobs',
  {
    id: uuid().primaryKey().defaultRandom(),
    demoId: uuid('demo_id')
      .notNull()
      .references(() => demoClients.id, { onDelete: 'cascade' }),
    status: text().notNull().default('queued'),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    worker: text(),
    startedAt: timestamp('started_at', { withTimezone: true, mode: 'string' }),
    endedAt: timestamp('ended_at', { withTimezone: true, mode: 'string' }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true, mode: 'string' }),
    error: text(),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [index('demo_build_jobs_next_idx').on(t.status, t.nextAttemptAt)]
);

export const demoNotifications = pgTable('demo_notifications', {
  id: uuid().primaryKey().defaultRandom(),
  demoId: uuid('demo_id').references(() => demoClients.id, { onDelete: 'cascade' }),
  kind: text().notNull(),
  title: text().notNull(),
  body: text().notNull().default(''),
  link: text(),
  createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' }).notNull().defaultNow(),
  readAt: timestamp('read_at', { withTimezone: true, mode: 'string' })
});
