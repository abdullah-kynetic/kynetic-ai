# Notes visibility: internal staff notes and client-visible notes

```
Module: Notes visibility        Spec id: SPEC-NOTES-VIS (proposed, number to be assigned)
Phase: not assigned             Status: draft (proposed, not approved)
PRD ids: F-22 (notes)           Known issues touched: none filed yet
Depends on: notes service (M3-03), view-as (SECURITY 2.6), RLS helpers (0000_roles_helpers.sql)
Amends: DATABASE notes table, SECURITY 2.2 permission matrix
Linear: KOS-249. Follows the KOS-184 review (t3/note-sanitization-offline-tests), defect 1.
Approved by / date: not approved
```

Date: 2026-12-30. This is a proposed spec only. It changes no application code, no schema and no flag. All examples use synthetic tenants ("client A", "client B") and synthetic people.

## Words used in this spec

- **Tenant**: one Kynetic client business, with its own data in the portal. "Client A" and "client B" are two synthetic tenants.
- **Client users**: people with a membership in a tenant. Today they have the tenant roles `owner` or `staff`.
- **Kynetic staff**: people with a Kynetic role, `admin` or `va`. They have no membership in a tenant. Today they reach tenant data only inside a view-as session, which is strictly read-only (SECURITY 2.6, changed 2026-11-17), or through platform roll-up functions.
- **Client-visible note** (`visibility = 'client'`): a note every client user of that tenant can read. This is how every note works today.
- **Internal note** (`visibility = 'internal'`): a note only Kynetic staff can read. No client user of any tenant can read it, find it, export it or be told about it.
- **Service token**: the scoped token that n8n, Alex and the Kynetic CRM tools use to call `/api/service/*` for one tenant.
- **System or worker context**: a background job that runs with a tenant context (for example the tenant export or the lead brief).

## 1. Purpose and non-goals

Kynetic staff need a place to write working notes about a client's records (for example "owner prefers a call after 4 PM", or "lead looks like a duplicate, check before the next run") without the client seeing them. Today that is not possible: the `notes` table has no visibility field, every client user of a tenant sees every note on a record, and Kynetic staff cannot write in a tenant at all because view-as is read-only. This spec adds one field, `visibility`, with two values, and defines who can create, read, edit, delete and change the visibility of each kind of note. The safe default is internal-only: a note written by any path that does not say otherwise is hidden from clients.

Non-goals:

- No change to tenant isolation. A note of client A is never visible to anyone acting in client B, whatever its visibility.
- No homeowner-facing notes. "Internal" here means "Kynetic only", not "hidden from the remodeler's own customers". Notes shown to a tenant's end customers would need their own spec (open question Q1).
- No change to view-as. View-as stays strictly read-only. Kynetic staff write internal notes through a separate, narrow platform path.
- No mentions or notifications on internal notes in this version.
- No change to `archive_notes` (the read-only Twenty archive) or `field_notes` (field mode). They are separate tables.
- No Kynetic edits to client-visible notes. Kynetic staff can read them in view-as, as today, and cannot change them.

## 2. Information flow

Current flow for a note (from `crm/src/server/notes/service.ts`, `crm/src/server/service-api/notes-write.ts`, `crm/src/server/imports/commit.ts`):

| Step | Writer | Table | Gate or flag | Side effects |
|---|---|---|---|---|
| Client user adds a note | `createNote` (tenant context, owner or staff) | `notes`, `note_mentions` | `requireModule('crm')`, RLS, view-as read-only | `activities` row "Note added", mention notifications (in-app and email), `audit` row |
| Service token adds a note | `recordServiceNote` (service tenant context) | `notes` | service scope, RLS | `activities` row, `audit` row |
| Onboarding import | `imports/commit.ts` | `notes` | `import.onboarding` (admin) | none beyond the import batch |
| Client user reads notes | `listNotes`, contact page | `notes` | RLS `tenant_select` | none |
| Data viewer | `data-viewer/registry.ts` (`notes` is `clientSafe`, searchable on `body_text`) | `notes` | RLS | none |
| Lead brief (LLM) | `llm/features/lead-brief.ts` reads the newest notes of a contact | `notes` | RLS | text goes into a brief the client sees |
| Tenant export | `admin/tenant-export.ts` writes `notes.csv` | `notes` | `asTenantAdmin` | export file |

Rows that change:

- Every write path above states `visibility = 'client'` explicitly in server code (never taken from input).
- A new row: **Kynetic staff add an internal note.** Writer: new platform service `internal-notes.ts` calling a `SECURITY DEFINER` function. Table: `notes` only. Side effects: one `audit` row. No `activities` row, no `note_mentions` rows, no notifications, no email.
- Reads by client users, the data viewer, the lead brief and the tenant export return client-visible notes only. RLS enforces this; each reader also filters on `visibility = 'client'` so the intent is visible in the code.
- A new row: **Kynetic admin publishes an internal note** (internal to client, one way). After publishing it behaves exactly like a client-visible note. No mention notifications are sent for a published note.

## 3. Data model

One new column on `notes`. No new table.

| Column | Type | Null | Default | Constraint |
|---|---|---|---|---|
| `visibility` | `text` | not null | `'internal'` (after backfill, see below) | `CHECK (visibility IN ('internal', 'client'))`, named `notes_visibility_check` |
| `published_at` | `timestamptz` | null | none | set once when an internal note is published; null otherwise |
| `published_by` | `uuid` | null | none | the Kynetic admin who published it |

Index: none new. The existing `notes_parent_idx` stays. Lists are filtered by parent first, and the extra `visibility` check on a few rows per record does not need its own index.

Proposed migration: `crm/drizzle/1630_notes_visibility.sql` (1630 is the next free number on `origin/main` today, 2026-12-30; not confirmed against other open branches). Order inside one transaction:

1. `ALTER TABLE notes ADD COLUMN visibility text NOT NULL DEFAULT 'client';` This fills every existing row with `'client'`, which is what every existing note is today.
2. `ALTER TABLE notes ALTER COLUMN visibility SET DEFAULT 'internal';` From now on a row inserted without a value is internal (the safe default).
3. `ALTER TABLE notes ADD CONSTRAINT notes_visibility_check CHECK (visibility IN ('internal', 'client'));`
4. `ALTER TABLE notes ADD COLUMN published_at timestamptz, ADD COLUMN published_by uuid;`
5. Replace the four `notes` policies and the `note_mentions` insert policy (section 4).
6. Create the `kynetic_note_internal_*` functions (section 5) and grant `EXECUTE` to `kynetic_app` only.

Backfill: step 1 is the backfill. Existing notes stay client-visible, so no client loses a note they can see today. Before 2026-11-17 an admin view-as session could write; any note written then by a Kynetic user is also kept as client-visible, because the client could already see it. A read-only check to list them for review (run only with Abdullah's yes on a staging copy):

```sql
SELECT n.tenant_id, n.id, n.created_at
FROM notes n JOIN users u ON u.id = n.author_id
WHERE u.kynetic_role IS NOT NULL;
```

Drizzle schema change (in `baseline.ts` or a new schema file): add `visibility: text().default('internal').notNull()`, `publishedAt`, `publishedBy`, and the check.

Rollback statement (loses all internal notes, which is why internal notes must be exported for Kynetic first if a rollback is ever needed):

```sql
DELETE FROM notes WHERE visibility = 'internal';
-- restore the four app_enable_tenant_rls policies on notes and the note_mentions insert policy
DROP FUNCTION kynetic_note_internal_create, kynetic_note_internal_update, kynetic_note_internal_delete,
  kynetic_note_internal_publish, kynetic_note_internal_list;
ALTER TABLE notes DROP CONSTRAINT notes_visibility_check,
  DROP COLUMN visibility, DROP COLUMN published_at, DROP COLUMN published_by;
```

## 4. Tenant isolation and RLS

The standard tenant policies (`app_enable_tenant_rls`) on `notes` are replaced by these. Tenant isolation (`tenant_id = app_tenant_id()`) stays in every policy.

```sql
-- Read: client users and workers see client notes; Kynetic staff see both, only inside view-as.
CREATE POLICY tenant_select ON notes FOR SELECT TO kynetic_app, kynetic_worker
  USING (tenant_id = app_tenant_id() AND (
    visibility = 'client'
    OR (app_role() IN ('admin', 'va') AND app_impersonator_id() IS NOT NULL)
  ));

-- Write through the app role: client notes only. Internal notes are written only by the
-- SECURITY DEFINER functions in section 5, so no app or worker query can create, change or
-- reveal one, and no query can turn a client note into an internal one or back.
CREATE POLICY tenant_insert ON notes FOR INSERT TO kynetic_app, kynetic_worker
  WITH CHECK (tenant_id = app_tenant_id() AND NOT app_read_only() AND visibility = 'client');
CREATE POLICY tenant_update ON notes FOR UPDATE TO kynetic_app, kynetic_worker
  USING (tenant_id = app_tenant_id() AND NOT app_read_only() AND visibility = 'client')
  WITH CHECK (tenant_id = app_tenant_id() AND NOT app_read_only() AND visibility = 'client');
CREATE POLICY tenant_delete ON notes FOR DELETE TO kynetic_app, kynetic_worker
  USING (tenant_id = app_tenant_id() AND NOT app_read_only() AND visibility = 'client');

-- Mentions can only hang off a client note.
CREATE POLICY tenant_insert ON note_mentions FOR INSERT TO kynetic_app, kynetic_worker
  WITH CHECK (tenant_id = app_tenant_id() AND NOT app_read_only()
    AND EXISTS (SELECT 1 FROM notes n WHERE n.id = note_id AND n.visibility = 'client'));
```

Dry run (2026-12-30): migration steps 1 to 3 and the select, insert and update policies above were tried on a throwaway local Postgres 16 with a minimal `notes` table and synthetic rows (not the real migrations). Results: the old row was backfilled to `client`; a row inserted without `visibility` became `internal`; an owner context of A saw only the client row; app-role inserts with `internal`, inserts with no `visibility`, and `UPDATE ... SET visibility = 'internal'` were all refused by RLS; an admin view-as context of A saw both rows; the same context on B saw none; an `admin` role without an impersonator saw only the client row. The `note_mentions` policy, the functions and the services were not tried.

Why `app_impersonator_id() IS NOT NULL`: in a tenant context the roles `admin` and `va` only appear in a view-as session, which also sets the impersonator. Requiring both means a worker or service context that ever ran with a Kynetic role by mistake still cannot read internal notes.

Which role reads and writes:

| Database role | Client notes | Internal notes |
|---|---|---|
| `kynetic_app` with a client user context | read, write (by RLS and the service rules) | none |
| `kynetic_app` in a view-as session | read | read |
| `kynetic_app` calling `kynetic_note_internal_*` | none | through the function only, after its role check |
| `kynetic_worker` (export, lead brief, retention) | read, write as today | none |
| `kynetic_owner` (migrations, the functions) | all | all |

Isolation tests are listed in section 15 (T-ISO-01 to T-ISO-06).

## 5. API surface

### Existing note functions (tenant context)

`createNote`, `updateNote`, `setNotePinned`, `deleteNote`, `listNotes` keep their inputs. The strict schemas keep rejecting a `visibility` key from callers (KOS-184 already tests this). Changes:

- `createNote` inserts `visibility: 'client'` explicitly.
- `NoteView` gains `visibility: 'client' | 'internal'` and `publishedAt: string | null`.
- `listNotes` returns client notes for client users. Inside view-as it returns both kinds, and the UI marks internal ones (section 10).
- `updateNote`, `deleteNote`, `setNotePinned` on an internal note from a tenant context: the row is not visible, so the caller gets `NOT_FOUND`, the same answer as for a note that does not exist. This hides that the note exists.
- The stale comment on `loadForWrite` ("or Kynetic admin in a write session") is corrected when the code is built, since view-as has no write mode since 2026-11-17.

### New platform service `crm/src/server/notes/internal-notes.ts` (platform context, `withPlatform`)

Each call re-checks the live Kynetic role and a verified two-factor staff session, as view-as does, then calls one `SECURITY DEFINER` SQL function that checks `app_role()` itself, writes the change and writes an `audit` row (with the actor, the tenant and the note id, never the note text).

| Function | SQL function | Who | Input | Output | Errors |
|---|---|---|---|---|---|
| `addInternalNote` | `kynetic_note_internal_create` | admin, va | `{ tenantId, contactId or companyId or dealId (exactly one), html }` | `NoteView` with `visibility: 'internal'` | `FORBIDDEN`, `VALIDATION` (parent not in that tenant, empty text), `NOT_FOUND` (tenant) |
| `editInternalNote` | `kynetic_note_internal_update` | the author (admin or va), or any admin | `{ tenantId, id, html }` | `NoteView` | `FORBIDDEN`, `NOT_FOUND` |
| `deleteInternalNote` | `kynetic_note_internal_delete` (soft delete) | the author, or any admin | `{ tenantId, id }` | none | `FORBIDDEN`, `NOT_FOUND` |
| `publishInternalNote` | `kynetic_note_internal_publish` | admin only | `{ tenantId, id }` | `NoteView` with `visibility: 'client'` | `FORBIDDEN`, `NOT_FOUND`, `CONFLICT` (already client) |
| `listInternalNotes` | `kynetic_note_internal_list` | admin, va | `{ tenantId, parent }` | `NoteView[]` | `FORBIDDEN` |

Rules inside the functions:

- HTML goes through the same `sanitizeNoteHtml` on save and on read. Internal notes are sanitized with an empty mention allow-set, so a mention chip becomes plain text and no `note_mentions` row is written.
- The parent check uses the composite foreign keys (`tenant_id, contact_id` and so on), so a Kynetic user cannot attach a note for client A to a record of client B.
- `pinned` is always false for internal notes. Pinning is a client-facing housekeeping action.
- Publishing is one way (internal to client). There is no function to make a client note internal.

Permission matrix rows added to `crm/src/server/auth/permissions.ts` (SECURITY 2.2):

| Row | admin | va | owner | staff |
|---|---|---|---|---|
| `notes.internal.read` | Y | Y | N | N |
| `notes.internal.write` | Y | Y | N | N |
| `notes.internal.publish` | Y | N | N | N |

Service API: `POST /api/service/notes` keeps writing client notes and sets `visibility: 'client'` explicitly. No service scope for internal notes in this version (open question Q7). MCP tools that add notes go through the service API and keep the same behavior.

Rate limit: the platform functions use the existing staff rate limit. Idempotency: not needed; each call writes one row and the caller sees the result.

## 6. Events and jobs

- Internal notes emit no `activities` row, because the activity timeline is shown to client users and "Note added" would reveal that an internal note exists.
- Internal notes emit no notification and no email. `notifyMentions` is never called for them.
- Publishing emits one `activities` row ("Note added", dated at publish time) so the client timeline matches what the client can now see. It sends no mention notifications.
- Queues: none new. The tenant export job and the lead brief job read through RLS and get client notes only.

## 7. Outbound and consent

Not applicable because this module causes no call, text or email. Internal notes never trigger the mention email, and publishing sends no notification.

## 8. Flags and kill switches

- Module key: notes stay under `requireModule('crm')`.
- Proposed flag `NOTES_INTERNAL_ENABLED`, default off. When off, the platform functions return `FORBIDDEN` and the internal-note panel is hidden. The schema change and the RLS change apply either way, because the RLS change is what protects clients.
- `PROVIDER_MODE` and `OUTBOUND_ENABLED` are untouched.

## 9. Provider contract

Not applicable because no provider is called.

## 10. UI states

- Contact, company and deal pages for client users: unchanged. They never show internal notes and never show a count that includes them.
- View-as (Kynetic staff): internal notes show in the same list with an "Internal, Kynetic only" badge, a different background token, and no pin control. A toggle "Show what the client sees" hides them (open question Q5).
- Platform panel "Internal notes" on the Kynetic admin view of a tenant: add, edit, delete, publish (admin only). States: loading, empty ("No internal notes on this record"), error, no permission (va sees no Publish button), flag off (panel hidden), phone width.
- Publish asks once: "Publish this note? The client will be able to read it, and this cannot be undone."
- Copy and design tokens follow `docs/DESIGN_SYSTEM.md`. Accessibility target WCAG 2.2 AA; the badge is text, not color alone.

## 11. Failure modes

| What fails | What the user sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| A new write path forgets to set `visibility` | The row gets the default `'internal'`, so the app-role insert is refused by RLS and the save fails with an error; nothing leaks and nothing is saved as the wrong kind | the database error | no | the source scan T-DEF-02 fails in CI first | add `visibility: 'client'` to that path |
| A client user guesses an internal note id | `NOT_FOUND` | normal request log | no | none | none needed |
| Kynetic user loses the role mid-session | `FORBIDDEN` on the next call | `audit` denial | no | none | none |
| Tenant suspended or offboarded | platform functions return `NOT_FOUND` for that tenant | `audit` | no | none | none |
| Bad input (empty, too long, two parents) | validation message | none | no | none | fix input |
| Publish clicked twice | second call returns `CONFLICT` | `audit` | no | none | none |
| Migration half applied | transaction rolls back as a whole | migration log | rerun | deploy runbook | rerun after fix |

## 12. Security and privacy

- Data class: free text that can contain personal data of the client's leads. Same class and retention as client notes (soft delete, then the existing retention purge).
- Internal note text never goes into `audit.after`, activity summaries, notifications, the lead brief, the data viewer for client users, or the tenant export.
- The lead brief adds an explicit `visibility = 'client'` filter, so an internal note never reaches text the client reads, even if RLS is later changed.
- Tenant export (`notes.csv`) adds an explicit `visibility = 'client'` filter and stays client-only (open question Q9).
- Search: there is no note search in `contacts/search.ts` today. The only note search is the data viewer (`search: ['body_text']`), which is covered by RLS and gets an explicit filter. Any future note search must use the same filter; test T-SRCH-01 pins this.
- Secrets: none.

## 13. Compliance

Not applicable because no regulated message, recording or payment is involved. Internal notes may hold lead personal data; they follow the same deletion path as client notes, so a lead deletion request removes both kinds.

## 14. Observability

- `audit` actions: `note.internal.create`, `note.internal.update`, `note.internal.delete`, `note.internal.publish`, and `note.internal.denied` for refused calls.
- A count of internal notes per tenant on the Kynetic admin tenant page (no text).
- No alert rules needed.

## 15. Test plan

All tests are offline: synthetic tenants A and B, a throwaway local Postgres (as in KOS-184), and `blockNetwork()` from `crm/tests/helpers/offline.ts` so any unmocked network call fails. Proposed files:

- `crm/tests/integration/notes-visibility-offline.test.ts` (integration, local Postgres): RLS and service rules.
- `crm/tests/unit/notes-visibility-matrix.test.ts` (unit): permission matrix rows.
- `crm/tests/unit/notes-visibility-writepaths.test.ts` (unit, source scan): every `insert(notes)` in `crm/src` states `visibility`.

Actors used in the tests:

| Actor id | Who | Context |
|---|---|---|
| A-OWN | owner of client A | tenant context A |
| A-STF | staff of client A | tenant context A |
| B-OWN | owner of client B | tenant context B |
| B-STF | staff of client B | tenant context B |
| K-ADM-VA | Kynetic admin | view-as of A (read-only) |
| K-VA-VA | Kynetic va | view-as of A (read-only) |
| K-ADM-VB | Kynetic admin | view-as of B |
| K-ADM-P | Kynetic admin | platform path |
| K-VA-P | Kynetic va | platform path (author of note IN-1) |
| K-VA2-P | a second Kynetic va | platform path (not the author) |
| SVC-A | service token for A | service tenant context A |
| SYS-A | worker job for A (export, lead brief) | tenant context A, role system |

Fixtures: note **IN-1** is internal, written by K-VA-P on synthetic contact "Test Contact A1" of client A. Note **CL-1** is client-visible, written by A-STF on the same contact.

### Access rules and their tests

Each rule is one row. "Read" covers list, open by id, data viewer, search, export and lead brief unless the row says otherwise.

| Rule | Note | Actor | Action | Expected | Test id |
|---|---|---|---|---|---|
| R01 | internal | A-OWN, A-STF | read (list, open by id) | not returned; open by id gives `NOT_FOUND` | T-VIS-01 |
| R02 | internal | B-OWN, B-STF | read | not returned; `NOT_FOUND` | T-VIS-02 |
| R03 | internal | K-ADM-VA, K-VA-VA | read in view-as of A | returned, with `visibility: 'internal'` | T-VIS-03 |
| R04 | internal | K-ADM-VB | read in view-as of B | not returned (other tenant) | T-VIS-04 |
| R05 | internal | K-ADM-P, K-VA-P, K-VA2-P | `listInternalNotes` for A | returned | T-VIS-05 |
| R06 | internal | SVC-A | any service read | not returned | T-VIS-06 |
| R07 | internal | SYS-A | tenant export `notes.csv` | not in the file | T-VIS-07 |
| R08 | internal | SYS-A | lead brief sources | not used | T-VIS-08 |
| R09 | internal | A-OWN, A-STF | data viewer list and search on its text | not returned | T-SRCH-01 |
| R10 | internal | K-ADM-P, K-VA-P | create (`addInternalNote`) | created, `visibility: 'internal'`, one `audit` row, no `activities` row | T-CRT-01 |
| R11 | internal | A-OWN, A-STF, SVC-A | create with `visibility: 'internal'` in input | rejected by the strict schema (`VALIDATION`) | T-CRT-02 |
| R12 | internal | any `kynetic_app` or `kynetic_worker` query | raw `INSERT ... visibility = 'internal'` | rejected by RLS `WITH CHECK` | T-CRT-03 |
| R13 | internal | K-ADM-VA, K-VA-VA | create inside view-as | rejected (read-only session) | T-CRT-04 |
| R14 | internal | A-OWN, A-STF, B-OWN, B-STF | `addInternalNote` | `FORBIDDEN` | T-CRT-05 |
| R15 | internal | K-VA-P | `addInternalNote` on a record of B passed with tenant A | `VALIDATION` (parent not in tenant) | T-CRT-06 |
| R16 | internal | K-VA-P (author), K-ADM-P | edit text | allowed, `audit` row | T-EDT-01 |
| R17 | internal | K-VA2-P (not author) | edit text | `FORBIDDEN` | T-EDT-02 |
| R18 | internal | A-OWN, A-STF | `updateNote` on IN-1 | `NOT_FOUND`, row unchanged | T-EDT-03 |
| R19 | internal | K-VA-P (author), K-ADM-P | delete | soft deleted | T-DEL-01 |
| R20 | internal | K-VA2-P | delete | `FORBIDDEN` | T-DEL-02 |
| R21 | internal | A-OWN, A-STF | `deleteNote` on IN-1 | `NOT_FOUND`, row unchanged | T-DEL-03 |
| R22 | internal | K-ADM-P | publish | becomes client, `published_at` and `published_by` set, one `activities` row, no notification | T-PUB-01 |
| R23 | internal | K-VA-P, K-VA2-P | publish | `FORBIDDEN` | T-PUB-02 |
| R24 | internal | A-OWN, A-STF | publish (any path) | `FORBIDDEN` or `NOT_FOUND`; still internal | T-PUB-03 |
| R25 | internal | A-OWN, A-STF | pin (`setNotePinned`) | `NOT_FOUND` | T-PIN-01 |
| R26 | internal | K-VA-P | create with a mention chip of A-STF | saved as plain text, no `note_mentions` row, no notification, no email | T-MEN-01 |
| R27 | internal | any `kynetic_app` query | raw insert into `note_mentions` for IN-1 | rejected by RLS | T-MEN-02 |
| R28 | client | A-OWN, A-STF | read | returned | T-CLV-01 |
| R29 | client | B-OWN, B-STF | read | not returned | T-CLV-02 |
| R30 | client | K-ADM-VA, K-VA-VA | read in view-as | returned | T-CLV-03 |
| R31 | client | SYS-A | export and lead brief | included | T-CLV-04 |
| R32 | client | A-OWN, A-STF, SVC-A, import | create | created with `visibility: 'client'` | T-CLV-05 |
| R33 | client | author, or A-OWN | edit text, delete | allowed (unchanged from today) | T-CLV-06 |
| R34 | client | A-STF (not author) | edit text, delete | `FORBIDDEN` (unchanged) | T-CLV-07 |
| R35 | client | A-OWN, A-STF | pin | allowed (unchanged) | T-CLV-08 |
| R36 | client | K-ADM-VA, K-VA-VA | edit, delete, pin | rejected (read-only session) | T-CLV-09 |
| R37 | client | anyone (app, worker, platform) | change to internal | no function exists; raw `UPDATE ... SET visibility = 'internal'` rejected by RLS `WITH CHECK` | T-CLV-10 |
| R38 | client | A-STF | mention A-OWN | `note_mentions` row and notification as today | T-CLV-11 |
| R39 | both | B users, view-as of B | read either note of A | not returned | T-ISO-01 |
| R40 | both | A users | read notes of B | not returned | T-ISO-02 |
| R41 | default | a raw insert by `kynetic_owner` with no `visibility` | column default | row is internal | T-DEF-01 |
| R42 | default | source scan of `crm/src` | every `insert(notes)` call | states `visibility` | T-DEF-02 |
| R43 | existing | migration on a copy with synthetic old notes | backfill | every old note is client, new default is internal | T-MIG-01 |
| R44 | internal | any create, edit, delete, publish | audit text | `audit` row has actor, tenant and note id, and no note text | T-AUD-01 |
| R45 | internal | K-ADM-P | notes count shown to client users on a record | count excludes internal notes | T-CNT-01 |
| R46 | n/a | permission matrix | `notes.internal.read`, `.write`, `.publish` | cells exactly as section 5 | T-MTX-01 |
| R47 | client | K-ADM-P, K-VA-P | `editInternalNote`, `deleteInternalNote`, `publishInternalNote` or `listInternalNotes` on CL-1 | `NOT_FOUND` for edit, delete and publish, and not listed; CL-1 unchanged (the platform path touches internal notes only) | T-CLV-12 |

Isolation rows required by the template, one per table changed:

| Test id | Table | Asserts |
|---|---|---|
| T-ISO-01 | `notes` | users and view-as of B cannot read any note of A (internal or client) |
| T-ISO-02 | `notes` | users of A cannot read any note of B |
| T-ISO-03 | `notes` | users of B cannot update or delete a note of A (`NOT_FOUND`, row unchanged) |
| T-ISO-04 | `note_mentions` | a mention row cannot point at a note of another tenant |
| T-ISO-05 | functions | `kynetic_note_internal_*` called with tenant A cannot read or change a note of B |
| T-ISO-06 | functions | a client user calling a `kynetic_note_internal_*` function directly gets an error and nothing changes |

### The worked example (the KOS-249 example)

T-EX-01, in `notes-visibility-offline.test.ts`:

1. K-VA-P calls `addInternalNote({ tenantId: A, contactId: A1, html: '<p>Owner prefers calls after 4 PM.</p>' })`.
2. As A-OWN and A-STF: `listNotes({ contactId: A1 })` does not contain it; opening it by id gives `NOT_FOUND`; the data viewer search for "after 4 PM" returns nothing; the contact's activity list has no new row; no notification row exists for any A user.
3. As B-OWN and B-STF: listing every note they can see and searching "after 4 PM" returns nothing; opening its id gives `NOT_FOUND`.
4. As K-ADM-VA (view-as of A): the note is listed with `visibility: 'internal'`.
5. The tenant export for A does not contain the text.

## 16. Acceptance

1. A note created through `createNote`, the service API or an import is client-visible (T-CLV-05).
2. A note inserted with no `visibility` is internal (T-DEF-01), and every insert in `crm/src` states it (T-DEF-02).
3. An internal note on a record of client A is not returned to any client user of A or of B by list, open by id, data viewer, search, export, lead brief, activity or notification (T-VIS-01, T-VIS-02, T-VIS-06 to T-VIS-08, T-SRCH-01, T-EX-01, T-CNT-01).
4. Kynetic admin and va can create and read internal notes; only the author or an admin can edit or delete them; only an admin can publish them (T-CRT-01, T-VIS-03, T-VIS-05, T-EDT-01 and 02, T-DEL-01 and 02, T-PUB-01 and 02).
5. No caller can create an internal note through the tenant app path, or make a client note internal (T-CRT-02 to T-CRT-05, T-CLV-10).
6. Internal notes write no mention, notification or email (T-MEN-01, T-MEN-02).
7. Existing notes stay client-visible after the migration (T-MIG-01).
8. Client-visible notes behave exactly as today for every role, and the Kynetic platform path cannot change them (T-CLV-01 to T-CLV-12).
9. Tenant isolation holds for both kinds (T-ISO-01 to T-ISO-06).
10. Audit rows for internal notes hold no note text (T-AUD-01).

## 17. Rollout and rollback

1. Approve this spec (Abdullah).
2. Build on a branch: migration, schema, services, tests. Run the offline tests on a throwaway local Postgres and `bun run verify` in `crm/`.
3. Apply the migration to a staging copy and to a fresh database; try the rollback on the staging copy.
4. Deploy needs Abdullah's explicit yes (`docs/runbooks/deploy.md`). `NOTES_INTERNAL_ENABLED` stays off at first; the RLS change is live from the deploy.
5. Turn the flag on for Kynetic staff after a check in view-as on a synthetic tenant.

Rollback: section 3. A rollback deletes all internal notes, so export them for Kynetic first. Client notes are not affected.

## 18. Open questions for Abdullah

Each is a yes or no with a recommended option. None of these are in `docs/saas/DECISIONS-NEEDED.md` yet; they get ids there when this spec is moved into the SaaS spec set.

| Id | Question | Recommended |
|---|---|---|
| Q1 | Does "internal" mean "Kynetic staff only" (this spec), and are notes hidden from a remodeler's own customers a separate, later spec? | Yes (recommended). |
| Q2 | Can a Kynetic va write internal notes, not only an admin? | Yes (recommended): va do the day-to-day work and their notes are audited. |
| Q3 | Is publishing (internal to client) admin only and one way? | Yes (recommended): showing text to the client speaks for Kynetic, and it cannot be unseen. |
| Q4 | Should a client-visible note be allowed to become internal? | No (recommended): the client may already have read it; delete it instead if it must go. |
| Q5 | Should Kynetic staff see internal notes inside view-as with an "Internal" badge and a "Show what the client sees" toggle? | Yes (recommended). The other option is a separate platform panel only. |
| Q6 | No mentions or notifications on internal notes for now? | Yes (recommended). Kynetic staff mentions would need a new table, since `note_mentions` points at tenant memberships. |
| Q7 | Do n8n, Alex and the Kynetic CRM tools keep writing client-visible notes through the service API, with no internal option for now? | Yes (recommended): those notes are about the client's own leads and clients see them today. |
| Q8 | Keep every existing note client-visible in the migration? | Yes (recommended): otherwise clients lose notes they can see now. |
| Q9 | Keep internal notes out of the tenant export (`notes.csv`) given to a client? | Yes (recommended). |
| Q10 | Move this file to `docs/saas/specs/` with a spec id once approved? The brief asked for `docs/specs/`, which does not match the repo's spec folder. | Yes (recommended), after approval. |
| Q11 | Ship behind `NOTES_INTERNAL_ENABLED`, default off? | Yes (recommended). |

## Findings from reading the code (not fixed here)

- `loadForWrite` in `crm/src/server/notes/service.ts` says "or Kynetic admin in a write session"; view-as has had no write mode since 2026-11-17 (`impersonation/evaluate.ts`). The comment is stale. Fix it when the build happens.
- The data viewer marks `notes` as `clientSafe` and searchable on `body_text`; it must get the client-only filter in the same build as the column, or internal notes would be searchable by client users the day they exist. RLS covers this too.
- The lead brief reads notes without a visibility filter; same treatment.
- Migration number 1630 is the next free number on `origin/main` on 2026-12-30; other open branches may take it first. Not confirmed.
