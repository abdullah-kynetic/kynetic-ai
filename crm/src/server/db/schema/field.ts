import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Migration 1260 (SPEC-6-08). Constraints, foreign keys and RLS live in the SQL migration.
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const fieldNotes = pgTable('field_notes', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  contactId: uuid('contact_id'),
  authorUserId: uuid('author_user_id'),
  kind: text().notNull(),
  body: text().notNull(),
  audioKey: text('audio_key'),
  clientUuid: uuid('client_uuid').notNull(),
  deviceCreatedAt: ts('device_created_at'),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const fieldPhotos = pgTable('field_photos', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  contactId: uuid('contact_id'),
  authorUserId: uuid('author_user_id'),
  storageKey: text('storage_key').notNull(),
  contentType: text('content_type').notNull(),
  bytes: integer().notNull(),
  caption: text(),
  takenAt: ts('taken_at'),
  clientUuid: uuid('client_uuid').notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});

export const fieldSignoffs = pgTable('field_signoffs', {
  id: uuid().defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  appointmentId: uuid('appointment_id').notNull(),
  contactId: uuid('contact_id'),
  authorUserId: uuid('author_user_id'),
  signerName: text('signer_name').notNull(),
  signatureKey: text('signature_key'),
  statementText: text('statement_text').notNull(),
  signedAt: ts('signed_at').notNull().defaultNow(),
  deviceCreatedAt: ts('device_created_at'),
  clientUuid: uuid('client_uuid').notNull(),
  createdAt: ts('created_at').notNull().defaultNow()
});
