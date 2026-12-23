import { integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Migration 1600 (SPEC-S4-A5). Constraints and RLS live in the SQL.
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const quoteCalculators = pgTable('quote_calculators', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  slug: text().notNull(),
  name: text().notNull(),
  status: text().notNull().default('draft'),
  config: jsonb().notNull(),
  disclaimer: text().notNull(),
  successMessage: text('success_message').notNull().default('Thanks. We will be in touch.'),
  allowedEmbedOrigins: text('allowed_embed_origins').array().notNull().default([]),
  createdBy: uuid('created_by'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  archivedAt: ts('archived_at')
});

export const quoteCalculatorLeads = pgTable('quote_calculator_leads', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  calculatorId: uuid('calculator_id').notNull(),
  idempotencyKey: text('idempotency_key').notNull(),
  inputs: jsonb().notNull(),
  estimateLow: integer('estimate_low').notNull(),
  estimateHigh: integer('estimate_high').notNull(),
  ip: text(),
  userAgent: text('user_agent'),
  createdAt: ts('created_at').notNull().defaultNow()
});
