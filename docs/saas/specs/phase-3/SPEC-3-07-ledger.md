# SPEC-3-07: Ledger and reconciliation

```
Module: Append-only ledger             Spec id: SPEC-3-07
Phase: 3                               Status: draft
PRD ids: none yet (T3-A adds)          Known issues touched: none
Depends on: SPEC-3-01                  Amends: PHASE-3-MONEY.md SPEC-3-07 row, DATABASE.md
Approved by / date:
```

Shared conventions: `INDEX.md`.

## 1. Purpose and non-goals

One append-only record of every money movement the portal knows about, per tenant, so that any balance on any screen can be rebuilt from entries and compared with the processor. Non-goals: it is not accounting software and does not produce tax filings; no editing or deleting entries ever (corrections are new reversing entries); no multi-currency in v1 (currency column exists, only USD accepted, other currencies rejected as a failure mode); no ledger for money the portal did not observe.

## 2. Information flow

Every writer of money state calls `postTransaction()` and nothing else writes `ledger_entries`.

| Source | Writer | Entries written |
|---|---|---|
| Verified webhook payment succeeded (SPEC-3-01) | worker handler | debit `processor_cash`, credit `receivable` (invoice) or `customer_deposits` (deposit) |
| Processor fee | worker | debit `processing_fees`, credit `processor_cash` |
| Refund | worker or Manual record | debit `refunds` (or `customer_deposits`), credit `processor_cash` |
| Dispute opened or lost | worker | debit `disputes`, credit `processor_cash`; won: reverse |
| Invoice issued (SPEC-3-05) | service | debit `receivable`, credit `revenue` |
| Void or write-off | service | reversing entries |
| Manual payment | owner action | same as payment, `verified=false` |

## 3. Data model

Migration `1162_ledger.sql`.

`ledger_transactions`: `id uuid pk`; `tenant_id uuid not null`; `counterparty_tenant_id uuid null` (set on Kynetic's own books when the other side is a client); `kind text not null` (payment, refund, fee, dispute, invoice, void, writeoff, adjustment, rebill); `source_type text not null`; `source_id uuid null`; `idempotency_key text not null`; `occurred_at timestamptz not null`; `recorded_at timestamptz not null default now()`; `reverses_transaction_id uuid null`; `verified boolean not null`; `memo text null` (no PII). Unique `(tenant_id, idempotency_key)`.

`ledger_entries`: `id uuid pk`; `tenant_id uuid not null`; `transaction_id uuid not null`; `account text not null` check in (`receivable`,`revenue`,`processor_cash`,`manual_cash`,`customer_deposits`,`processing_fees`,`refunds`,`disputes`,`write_offs`,`tax_collected`,`usage_rebill_revenue`); `side text not null` check in (`debit`,`credit`); `amount_minor bigint not null` check `> 0`; `currency text not null default 'USD'` check `= 'USD'` in v1; `recorded_at`. Index `(tenant_id, account, recorded_at)`; `(transaction_id)`. A deferred constraint trigger requires debits equal credits per transaction at commit.

`processor_balance_txns`: imported from the processor's own report: `id`, `tenant_id`, `connection_id`, `external_id text`, `type text`, `amount_minor bigint` (signed), `fee_minor`, `net_minor`, `currency`, `available_on date`, `occurred_at`, unique `(connection_id, external_id)`.

`reconciliation_runs`: `id`, `tenant_id`, `connection_id`, `period_start date`, `period_end date`, `ledger_total_minor bigint`, `processor_total_minor bigint`, `difference_minor bigint`, `status` (`match`,`mismatch`,`unverified_only`), `created_at`. `reconciliation_lines`: run id, `processor_external_id`, `ledger_transaction_id null`, `state` (`matched`,`missing_in_ledger`,`missing_at_processor`,`amount_differs`).

Append-only enforcement, three layers: (1) `REVOKE UPDATE, DELETE, TRUNCATE ON ledger_transactions, ledger_entries FROM` app, worker and auth roles; (2) a `BEFORE UPDATE OR DELETE` trigger that raises, which also stops the table owner except through the documented break-glass migration role; (3) a test that tries each as each role. Backfill: none for existing agency drafts; `agency_invoice_drafts` stay drafts (DN-03). Rollback: drop the new tables (no other table depends on them before SPEC-3-05).

## 4. Tenant isolation and RLS

RLS on all four tables by `tenant_id`. Clients read only their own entries (owner and staff with `payments:read`); partners and VAs read none; admin reads all. INSERT only through the `postTransaction` function (SECURITY DEFINER, owned by the owner role, checks that the caller's tenant equals `tenant_id`; worker role may post for the tenant named on the event). Tests: client A cannot read or insert for B; app role UPDATE and DELETE fail (A2).

## 5. API surface

| Route | Auth | Output | Limit |
|---|---|---|---|
| `GET /api/ledger/entries?from&to&account&cursor` | client owner or `payments:read`; scope `ledger:read` for service | page of 100 entries | 60/min |
| `GET /api/ledger/summary?period=YYYY-MM` | same | totals per account | 60/min |
| `GET /api/ledger/reconciliation?period` | same | latest run and lines | 30/min |
| `POST /api/ledger/reconciliation/run` | admin or owner | `{runId}` (queued) | 6/min; idempotent per `(connection, period)` while running |
| `GET /api/ledger/export.csv?period` | owner | CSV; every export writes an audit row | 6/min |
| MCP `get_ledger_summary`, `get_reconciliation_report` | `ledger:read` | read only | |

There is no write route. Manual adjustments are not offered in v1 (OQ-3-06).

## 6. Events and jobs

Events: `money.ledger.posted` (transaction id only). Queue `ledger.reconcile` (payload `{tenantId, connectionId, period}`), nightly at 03:30 UTC for the previous day and on demand; it imports processor balance transactions through `PaymentProvider.readStatus`-family report call (adapter method `listBalanceTransactions`, added to the interface as optional capability `balanceReport`), compares, writes a run, and on `mismatch` raises alert `ledger_mismatch` and notifies admin (and the owner only when `difference` persists for 2 runs). Retry policy `retrying`; exhaustion alerts admin.

## 7. Outbound and consent

None. The module sends nothing.

## 8. Flags and kill switches

`LEDGER_POSTING_ENABLED` (default true when `payments` module is on; if false, handlers queue and wait, nothing is dropped). Reconciliation job flag `LEDGER_RECONCILE_ENABLED` default false in production until the first test-mode month passes.

## 9. Provider contract

Optional adapter method `listBalanceTransactions(ctx, {from, to, cursor})` returning signed minor-unit rows [K: Stripe balance transactions API]. Manual has no report, so `reconciliation_runs.status='unverified_only'` and the screen shows "Manual payments recorded: N, total, not verified automatically". Stub returns fixtures. Timeouts 20 s per page, at most 50 pages per run; 429 retried with backoff.

## 10. UI states

Screen: Money, Ledger (client owner) and admin Reconciliation.

| State | Copy |
|---|---|
| loading | skeleton table |
| empty | "No money activity yet." |
| error | "Could not load the ledger. Try again." |
| partial | totals shown, reconciliation "Not run yet" |
| success | entries table (date, description, debit/credit, amount), month summary, reconciliation chip Match or Needs review |
| no permission | page hidden; direct URL 403 |
| module off or flag off | "Payments are not switched on." |
| phone width | entries as cards, summary first |

Amounts right-aligned, tabular figures; mismatch chip has text. WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Unbalanced transaction | write refused, event retried | `ledger.unbalanced` | queue | alert (a bug) | fix code, replay |
| Duplicate post | silently the same transaction | `ledger.idempotent_hit` | none | none | none |
| Currency not USD | event stored, entry refused, admin alert | `ledger.currency_rejected` | none | alert | decide per OQ |
| Processor report unavailable | "Reconciliation delayed" | `reconcile.provider_error` | job retries | after 3 failed nights | rerun |
| Mismatch | Needs review chip | run lines | none | `ledger_mismatch` | investigate lines, post reversing or missing entries by replaying events |
| Worker crash mid-post | none (one DB transaction) | | queue | none | none |
| Tenant suspended | ledger still readable and still posts | | | | |
| Clock | `occurred_at` from processor time; `recorded_at` server time; periods cut on tenant timezone dates, stored UTC | | | | |

## 12. Security and privacy

Entries hold amounts, accounts and source ids only, no names or contact data (joins to invoices supply those under RLS). Retention: never deleted while the tenant exists; on tenant deletion, entries are exported to the owner then retained 7 years or the period counsel names (OQ-3-07), with identifying joins removed. CSV exports are audited. Never log amounts together with contact data.

## 13. Compliance

Financial record retention and the right-to-delete interaction (OQ-3-07, counsel or accountant). Not tax advice; screens say so (SPEC-3-10).

## 14. Observability

Metrics: entries posted per day, reconciliation status per tenant, `difference_minor` per run, post latency. Alerts `ledger_mismatch`, `ledger_unbalanced`. Screen: admin Reconciliation (list of tenants with latest status).

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-07-A1 | integration with fixtures; smoke with real test mode | `crm/tests/integration/money/reconciliation.test.ts` | ledger total for a test period equals the sum of processor balance transactions |
| SPEC-3-07-A2 | integration | `crm/tests/integration/money/ledger-append-only.test.ts` | app, worker and auth roles cannot UPDATE, DELETE or TRUNCATE; trigger blocks owner |
| SPEC-3-07-A3 | integration | same | unbalanced transaction fails at commit |
| SPEC-3-07-A4 | integration | same | same idempotency key twice leaves one transaction |
| SPEC-3-07-A5 | flow | `crm/tests/flow/money-refund.test.ts` | refund adds offsetting entries; originals unchanged |
| SPEC-3-07-A6 | integration | `isolation.test.ts` | tenant A cannot read or post for B |
| SPEC-3-07-A7 | flow | `crm/tests/flow/money-scripted-month.test.ts` | scripted month (payments, partial refund, dispute lost, fee) reconciles to zero difference |
| SPEC-3-07-A8 | integration | reconciliation.test.ts | a deleted processor transaction is reported `missing_at_processor` |
| SPEC-3-07-A9 | integration | ledger-append-only.test.ts | non-USD amount refused |
| SPEC-3-07-A10 | integration | reconciliation.test.ts | Manual-only tenant gets `unverified_only`, never `match` |

## 16. Acceptance

1. The ledger equals the processor's own report for the test period (A1, A7). 2. No role can change or remove an entry (A2). 3. Every transaction balances (A3). 4. Replays add nothing (A4). 5. A refund never edits history (A5). 6. Tenants are isolated (A6). 7. Manual money is never shown as verified (A10).

## 17. Rollout and rollback

Migration 1162 first (before any handler). Posting enabled for tenant zero in test mode, one scripted month run, then reconciliation flag on. Rollback: disable posting (events queue), do not drop tables once entries exist; if the module must be removed, export entries first. A rollback with entries present loses nothing; dropping tables would, so it is refused by runbook.

## 18. Open questions

OQ-3-06 (manual adjustments), OQ-3-07 (retention), OQ-3-01 (migration numbers).
