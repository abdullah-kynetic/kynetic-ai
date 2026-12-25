import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid
} from 'drizzle-orm/pg-core';

// Problem scan table. Platform-level: no tenant_id, so a scan never reaches a client list, report or bill
// (migration 1640). Collector evidence (URL, date) lives in `signals`; per-problem findings in `findings`.
export const problemScans = pgTable(
  'problem_scans',
  {
    id: uuid().primaryKey().defaultRandom(),
    businessName: text('business_name').notNull(),
    websiteUrl: text('website_url').notNull().default(''),
    metro: text().notNull(),
    city: text().notNull().default(''),
    state: text().notNull().default(''),
    category: text().notNull().default(''),
    reviewCount: integer('review_count'),
    rating: numeric({ precision: 3, scale: 2, mode: 'number' }),
    phoneLineType: text('phone_line_type').notNull().default(''),
    source: text().notNull().default('manual'),
    prospectId: uuid('prospect_id'),
    input: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    status: text().notNull().default('queued'),
    error: text(),
    signals: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    findings: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    fitPassed: boolean('fit_passed').notNull().default(false),
    fitReasons: text('fit_reasons')
      .array()
      .notNull()
      .default([] as string[]),
    fitScore: integer('fit_score').notNull().default(0),
    sizeSignals: jsonb('size_signals').$type<Record<string, unknown>>().notNull().default({}),
    mainProblem: text('main_problem'),
    secondProblem: text('second_problem'),
    businessScore: numeric('business_score', { precision: 8, scale: 3, mode: 'number' })
      .notNull()
      .default(0),
    card: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdBy: uuid('created_by'),
    scannedAt: timestamp('scanned_at', { withTimezone: true, mode: 'string' }),
    createdAt: timestamp('created_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'string' })
      .notNull()
      .defaultNow()
  },
  (t) => [
    index('problem_scans_metro_idx').on(t.metro, t.status, t.createdAt.desc()),
    index('problem_scans_prospect_idx').on(t.prospectId)
  ]
);
