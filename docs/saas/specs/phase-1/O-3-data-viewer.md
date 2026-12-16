# O-3: Safe data viewer (registry, row drawer, audited CSV)

```
Module: Data viewer                       Spec id: SPEC-OBS-03
Phase: 1                                  Status: built by T1-E; derived from OBSERVABILITY-AND-DATA-VIEWER-SPEC.md 5.4, 7, 9, 11
PRD ids: F-60                             Known issues touched: none
Depends on: O-1                           Decisions: DN-20 to DN-23 (no SQL box; clients see own data; partners masked; exports audited)
```

## 1. Purpose and non-goals
A read-only table browser so an owner, a partner or a client can answer "what is in the database for this record" without a SQL console. Non-goals: editing, deleting, SQL box, files viewer (O-5), runs list and replay (O-6).

## 2. How it works
- Registry (`crm/src/server/data-viewer/registry.ts`, code, reviewed): every schema table has a decision, `allow`, `redact` or `hidden`. Allowed tables name their default sort, sortable columns (not null), searchable columns, and per column policy: `hide` (never selected), `redact` (placeholder only), `pii` (phone, email, address: masked for partners), `piiText` (free text where phone and email patterns are masked).
- Query builder: table and column names come only from the registry and the drizzle schema; values are bound parameters; casts use the schema column type. Keyset paging on (sort column, id). Filters: is, is not, contains, greater/less, empty, not empty (max 5). A masked viewer cannot filter or search masked columns.
- Row drawer: all visible columns, rows that point at this row (one hop, from declared and `<thing>_id` foreign keys), and the rows it points at.
- Saved views: `data_viewer_views` (migration 1136), per user and table. Writes even in a read-only staff context because it is a preference.
- CSV export: capped at 10,000 rows, first line is a watermark (who, when, table, masked, capped), cells neutralised against spreadsheet formulas, audited as `data.export`.
- Screens: `/admin/data` (staff pick a client) and `/dashboard/data` (a client's own tenant). Export routes `/admin/data/export` and `/dashboard/data/export`.

## 3. Access
| Role | Tables | PII | Export |
|---|---|---|---|
| Owner (admin) | all allowed | masked by default; "Show contact details" is audited (`data.unmask`) | yes |
| Partner (va) | all allowed | always masked | yes, masked, audited |
| Client owner | client-safe tables of own tenant | own data, unmasked | yes, own data, capped |
| Client staff | client-safe tables of own tenant | own data | no |
Staff opens are audited (`data.view`, `data.view_row`). Isolation is RLS (`withTenant`) plus an explicit `tenant_id` filter.

## 4. Acceptance (each line is a test)
- SPEC-OBS-03-A6 A new table without a registry decision fails the build (`tests/guards/data-viewer-registry.test.ts`).
- SPEC-OBS-03-A8 CSV export is capped, audited, watermarked and role gated (`tests/integration/data-viewer.test.ts`, `tests/e2e/history.spec.ts`).
- SPEC-OBS-03-A10 A page of a 100k-row table loads in under 300 ms with keyset paging (same file).
- SPEC-OBS-03-A5 A tenant cannot read another tenant's rows by table or by row id.
- SPEC-OBS-03-A4 Partners see masked contact data; the owner's unmask is audited.

## 5. Not built yet
Files viewer (O-5), replay buttons, runs list screen (O-6), an area-nav link (area-nav.ts is not T1-E's file), MCP tools.
