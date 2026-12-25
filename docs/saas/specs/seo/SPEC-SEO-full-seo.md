# SPEC-SEO: Full SEO system (stage 4, step S4-A1)

```
Module: seo                              Spec id: SPEC-SEO
Phase: 1                                 Status: built
Checklist step: S4-A1                    Known issues touched: none
Depends on: S2-01 (SPEC-PR-02)           Amends: SPEC-PR-03 (full_seo becomes existing)
Approved by / date: Abdullah, 2026-12-23 (new work A: "full SEO ... with flags off")
```

## 1. Purpose and non-goals
"Full SEO" is the Phase 1 system sold as ongoing weekly optimization, not plug-and-forget. This step gives each client who has it a place where the work is tracked and shown: a per-client SEO checklist, a keyword list with rank checks, a directory citation check, and a monthly report. A Kynetic admin does the work and records it; the client owner reads it.

Non-goals:
- Sends nothing. No email, text or push of the report. A report is a draft until an admin marks it reviewed, and nothing in this module can deliver it. Delivery, if wanted later, is a separate step through the outbound gate.
- No real rank or citation provider. Only a stub exists. The live provider is not written and selecting it fails closed.
- No writes to a client's site, Google Business Profile or any directory.
- No AI step. The report is computed from rows by plain code, so there is nothing to cut in the Phase 1 eval.
- No price here. The price lives in the pricing catalog (`full_seo`, draft).

## 2. Information flow
| Step | Writer | Table | Provider | Gate or flag | Audit |
|---|---|---|---|---|---|
| 1 Checklist created from the template | `ensureSeoChecklist` | `seo_checklist_items` | none | module `seo` | `seo.checklist_created` |
| 2 Admin sets an item's status | `setSeoItemStatus` | `seo_checklist_items` | none | module `seo`, admin only | `seo.item_status` |
| 3 Admin adds or removes a keyword | `addSeoKeyword`, `removeSeoKeyword` | `seo_keywords` | none | module `seo`, admin only | `seo.keyword_added`, `seo.keyword_removed` |
| 4 Checks run | `runSeoChecks` | `seo_rank_snapshots`, `seo_citations` | stub rank and citation provider | module `seo`, flag `SEO_ENABLED`, admin only | `seo.checks_run` |
| 5 Monthly report drafted | `generateSeoReport` | `seo_reports` | none | module `seo`, admin only | `seo.report_generated` |
| 6 Admin reviews the report | `reviewSeoReport` | `seo_reports` | none | module `seo`, admin only | `seo.report_reviewed` |
| 7 Owner reads | `getSeoOverview` | read only | none | module `seo` | none |

## 3. Data model
Migration `1560_seo.sql`. Rollback: drop the five tables in reverse order, delete the `seo` rows from `tenant_modules` and `module_catalog`, and restore the check constraint without `seo`. Records are lost; no other table is touched.

- `seo_checklist_items`: `id`, `tenant_id`, `item_key` (unique per tenant), `category` (technical, on_page, local, content, reputation), `title`, `status` (todo, in_progress, done, needs_attention, not_applicable), `notes` (max 2000), `done_at`, `sort_order`, timestamps.
- `seo_keywords`: `id`, `tenant_id`, `keyword` (1 to 120), `location` (0 to 120), `active`, `created_at`. One row per tenant, lower-cased keyword and location.
- `seo_rank_snapshots`: `id`, `tenant_id`, `keyword_id`, `captured_on`, `position` (1 to 100, null means not in the top 100), `source`, `created_at`. One row per keyword per day.
- `seo_citations`: `id`, `tenant_id`, `directory`, `status` (listed, missing, inconsistent), `checked_on`, `source`. One row per directory, holding the latest check.
- `seo_reports`: `id`, `tenant_id`, `period_start` (first of a month), `status` (draft, reviewed), `summary` (jsonb), `generated_at`, `reviewed_by`, `reviewed_at`. One row per month.

All five tables are tenant tables: forced RLS, `GRANT SELECT, DELETE` to `kynetic_rollup`, an entry in the baseline-ops table list and a hidden data-viewer entry.

The default checklist has 14 items: technical (HTTPS, mobile friendly, page speed, sitemap and robots), on page (titles and descriptions, one H1 per page, service pages, image alt text), local (Google Business Profile complete, name address phone consistent, directory citations), content (monthly post, service area pages) and reputation (review link on every customer message).

## 4. Tenant isolation and RLS
Standard tenant policies on every table. A client owner can read their own rows and no one else's. Writes are allowed only for a Kynetic admin acting in the tenant (checked in code, the same rule as presence). Owners and staff get FORBIDDEN on any write.

## 5. API surface
- Service API `GET /api/service/seo` (scope `reputation:read`): checklist, keywords, latest rank per keyword, citations, latest report. Each read writes a `service.read` audit row. Module off answers 403.
- MCP tool `get_seo_overview` is the same route.
- Screen: `/dashboard/reputation/seo` (owner read) and a tab named SEO under Reputation. The admin console edits through the same service functions; no new public route.
- No write route in the service API in this step.

## 6. Events and jobs
None. Checks run when an admin starts them. A scheduled weekly job is later work and needs its own step.

## 7. Outbound and consent
This module never contacts a person. A test reads the module's source and fails if it imports anything from the messaging, outbound, email, sms or voice code, and a second test shows the outbound tables are empty after a full cycle.

## 8. Flags and kill switches
- Module key `seo`, off for every tenant until staff turn it on.
- Env flag `SEO_ENABLED`, default `false`. While off, `runSeoChecks` refuses with FORBIDDEN (the closed error list has no SEO code) and writes nothing. Checklist, keywords and reports still work, because they call no provider.
- `PROVIDER_MODE=stub` selects the stub provider. `live` has no SEO provider and fails closed with PROVIDER_ERROR.

## 9. Provider contract
`SeoProvider.checkRank(keyword, location)` returns `{ position: number | null }`. `SeoProvider.checkCitation(directory, business)` returns `{ status: 'listed' | 'missing' | 'inconsistent' }`. The stub is deterministic from a hash of its inputs, never touches the network and is stable across runs.

## 10. Acceptance
| id | Criterion | Test |
|---|---|---|
| A1 | `seo` is a module key and a catalog row. With the module off every read and write answers MODULE_DISABLED, and records survive being turned off and on | integration |
| A2 | `ensureSeoChecklist` creates the 14 template items once; a second call adds none and keeps edits | integration |
| A3 | An admin can set an item status; `done` stamps `done_at`, other statuses clear it; an unknown id is NOT_FOUND; the change is audited | integration |
| A4 | Keywords are unique per tenant ignoring case, at most 25 active, and removal keeps old snapshots | integration |
| A5 | With `SEO_ENABLED` off, `runSeoChecks` refuses with FORBIDDEN (message names SEO_ENABLED) and writes no row | integration |
| A6 | With the flag on, `runSeoChecks` writes one rank snapshot per active keyword and one citation per directory; a second run the same day adds no row | integration |
| A7 | The stub provider is deterministic, and `PROVIDER_MODE=live` fails closed with PROVIDER_ERROR | unit |
| A8 | `generateSeoReport` computes the summary from rows only (checklist counts, rank movement, citations) and is a draft | integration |
| A9 | Regenerating a draft replaces it; a reviewed report is never overwritten | integration |
| A10 | Owners and staff cannot write; only an admin can review a report | integration |
| A11 | Tenant B sees none of tenant A's rows in any of the five tables and cannot insert into A | integration |
| A12 | The module imports nothing from messaging or outbound code, and a full cycle leaves the outbound tables empty | unit and integration |
| A13 | `SEO_ENABLED` is in the flag registry with default false | unit |
| A14 | `GET /api/service/seo` has an MCP tool and the scope the route requires | unit |
| A15 | The catalog readiness map marks `full_seo` as existing with module `seo` | unit |

## 11. Rollback
Turn the module off per client, leave `SEO_ENABLED` false. To remove the feature, revert the PR and apply the rollback in section 3.

## Addendum 2026-12-25: local rank grid and GBP checklist

A per-client rank grid heatmap and a seven-item Google Business Profile checklist were added on top of this module (migration 1660, flag `RANK_GRID_ENABLED`, off by default). It reuses the `seo` module switch and the admin-writes, client-reads rule. Details, free and paid paths and open items: `docs/rank-grid/README.md`.
