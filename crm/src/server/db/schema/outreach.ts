import { sql } from 'drizzle-orm';
import {
  check,
  date,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid
} from 'drizzle-orm/pg-core';
import { agencyWorkspaces } from './agency';
import { users } from './baseline';

const tenantCol = () =>
  uuid('tenant_id')
    .notNull()
    .references(() => agencyWorkspaces.tenantId, { onDelete: 'restrict' });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

/** Kynetic's own hand outreach, by metro. Agency workspace only. Nothing here sends anything. */
export const outreachMetros = pgTable(
  'outreach_metros',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    name: text().notNull(),
    state: text(),
    rankOrder: integer('rank_order').notNull().default(1),
    batchSize: integer('batch_size').notNull().default(5),
    activeBatches: integer('active_batches').notNull().default(1),
    notes: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow()
  },
  (t) => [uniqueIndex('outreach_metros_tenant_name_key').on(t.tenantId, t.name)]
);

export const outreachOwners = pgTable(
  'outreach_owners',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    metroId: uuid('metro_id'),
    businessName: text('business_name').notNull(),
    ownerName: text('owner_name'),
    website: text(),
    city: text(),
    state: text(),
    rankInMetro: integer('rank_in_metro'),
    mainProblem: text('main_problem').notNull().default(''),
    secondProblem: text('second_problem').notNull().default(''),
    customProjectUrl: text('custom_project_url'),
    loomUrl: text('loom_url'),
    source: text().notNull().default('manual'),
    status: text().notNull().default('new'),
    notes: text().notNull().default(''),
    importBatch: text('import_batch'),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at').notNull().defaultNow()
  },
  (t) => [
    index('outreach_owners_metro_rank_idx').on(t.tenantId, t.metroId, t.rankInMetro),
    check(
      'outreach_owners_status_check',
      sql`${t.status} in ('new','in_sequence','replied','booked','declined','do_not_contact')`
    )
  ]
);

export const outreachContacts = pgTable(
  'outreach_contacts',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    ownerId: uuid('owner_id').notNull(),
    kind: text().notNull(),
    value: text().notNull(),
    source: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow()
  },
  (t) => [
    check(
      'outreach_contacts_kind_check',
      sql`${t.kind} in ('owner_cell','business_phone','email','linkedin','instagram','other')`
    )
  ]
);

export const outreachTouches = pgTable(
  'outreach_touches',
  {
    id: uuid().defaultRandom().primaryKey(),
    tenantId: tenantCol(),
    ownerId: uuid('owner_id').notNull(),
    contactId: uuid('contact_id'),
    seq: integer().notNull(),
    channel: text().notNull(),
    dueOn: date('due_on', { mode: 'string' }).notNull(),
    messageTemplate: text('message_template').notNull().default(''),
    status: text().notNull().default('pending'),
    doneAt: ts('done_at'),
    doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
    outcome: text().notNull().default(''),
    createdAt: ts('created_at').notNull().defaultNow()
  },
  (t) => [
    index('outreach_touches_due_idx').on(t.tenantId, t.status, t.dueOn),
    check(
      'outreach_touches_channel_check',
      sql`${t.channel} in ('call','linkedin','instagram','other')`
    ),
    check('outreach_touches_status_check', sql`${t.status} in ('pending','done','skipped')`)
  ]
);
