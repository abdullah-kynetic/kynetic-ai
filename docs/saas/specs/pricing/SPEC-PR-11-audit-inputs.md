# SPEC-PR-11: Audit inputs on a prospect or deal

```
Module: Audit inputs                      Spec id: SPEC-PR-11
Phase: 1                                  Status: draft
Checklist step: S1-11                     Known issues touched: none
Depends on: nothing                       Feeds: S1-12 (value formula), S1-13, S1-15
Approved by / date: Abdullah, 2026-12-22 prompt (minimum scope, "Audit inputs")
```

## 1. Purpose and non-goals
Hold the numbers Abdullah collects on the audit call, so the value formula (S1-12) has inputs. Staff enter them on a prospect or a deal and every save is a new, kept version. Non-goals: any price or formula (S1-12), anything sent to a prospect, a client-facing form.

## 2. Information flow
Staff form (agency admin only) -> `saveAuditInputs` -> `agency_audit_inputs` (append-only) + `audit_log` row. A prospect that moves to Sales keeps its versions: reads for the deal include the prospect's versions, and a save against a prospect that already moved lands on the deal. No event, no job, no provider, nothing outbound.

## 3. Data model
Migration `1430_agency_audit_inputs.sql` (range 1430-1434). Table `agency_audit_inputs`: `id`, `tenant_id` (agency workspace), exactly one of `deal_id` or `prospect_id`, `version` (1, 2, 3 ... per deal or prospect), the audit numbers, `locations`, `founder`, `note`, `created_by`, `created_at`. Rows are never updated or deleted by the app roles.

| Field | Meaning | Allowed |
|---|---|---|
| `new_leads_per_month` | new inbound leads | whole number 0 to 100000 |
| `lead_to_job_rate_bps` | share of leads that become jobs | 0 to 10000 basis points (form takes percent, 0 to 100) |
| `missed_calls_per_month` | missed inbound calls | whole number 0 to 100000 |
| `quotes_per_month` | quotes sent | whole number 0 to 100000 |
| `quote_close_rate_bps` | share of quotes that become jobs | 0 to 10000 basis points |
| `past_contacts` | contactable past leads and customers | whole number 0 to 10000000 |
| `avg_job_revenue_cents` | average revenue per job | 0 to $10,000,000 (form takes dollars) |
| `locations` | number of locations | 1 to 100 |
| `founder` | founder pricing yes or no | boolean |
| `note` | free text from the call | up to 500 characters |

Reading note: the checklist row says "8 numbers + locations"; the row text lists seven numbers plus locations, which is what is stored. Another number is one more column in a later migration.

## 4. Tenant isolation and RLS
Tenant table with row security like the other agency tables. Insert needs the admin app role (restrictive policy); update and delete are revoked from the app and worker roles; the rollup role keeps select and delete for client deletion.

## 5. API surface
`saveAuditInputs(caller, raw)`, `listAuditInputVersions(caller, subject)`, `getLatestAuditInputs(caller, subject)` in `server/agency/audit-inputs.ts`. Staff page `/admin/agency/audit-inputs?dealId=...` or `?prospectId=...` with the form and the version list. No public route, no MCP tool yet.

## 6. Events and jobs
None.

## 7. Outbound and consent
Nothing is sent. Numbers are business figures, not contact data.

## 8. Acceptance
| A1 | integration | A save creates version 1 and a second save creates version 2; both stay readable, newest first |
| A2 | integration | A prospect can hold several saved versions, each with its own numbers |
| A3 | unit | Rates must be 0 to 100 percent, counts whole numbers in range, locations 1 to 100; bad input is refused with the field named |
| A4 | unit | Percent converts to basis points and dollars to cents without rounding drift (12.5 percent is 1250 bps, $19.99 is 1999 cents) |
| A5 | integration | Exactly one of deal or prospect must be given; an unknown id is refused |
| A6 | integration | A saved version cannot be changed or deleted by the app role |
| A7 | integration | A prospect that moved to Sales: a save lands on the deal, and the deal's list includes the prospect's older versions in one continuous version sequence |
| A8 | integration | Only an agency admin can save; a non-admin staff caller is refused |
| A9 | integration | Each save writes one `audit_log` row naming the version and subject, no numbers beyond the version |
