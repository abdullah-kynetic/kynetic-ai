# SPEC-3-03 build note: payment connections table and service (S3-14)

Amends `SPEC-3-03-payment-adapters.md` sections 3, 4 and 6 for the first slice. Migration `1550_payment_connections.sql` (spec text said 1161; the range was reassigned, OQ-3-01).

Built: `payment_connections` with RLS (everyone in the client reads; owner, Kynetic admin and the worker write; nobody deletes), a Manual row for every client (backfill plus a trigger on tenant insert), and `src/server/payments/connections.ts`: list, start (signed tenant-bound 10-minute state, one pending row per provider), complete (state single-use: the nonce hash is cleared in the same statement that activates), disconnect (refused with CONFLICT while sent, viewed or partly paid invoices point at the connection unless acknowledged; repeat is a no-op; Manual cannot be disconnected).

Differences from the spec text, on purpose:
- Single-use state is a hashed nonce on the connection row, not a separate table.
- No routes, screen, MCP tools or `payments:read` permission yet; there is no staff permission system to hang it on, so reads are tenant-wide. No new flag or module key was added (nothing is reachable from the web).
- Secrets for a connection go in `tenant_secrets` as provider `payments`, name `<connection id>.<name>`; nothing writes them yet.
- No foreign keys from `invoices`, `payments`, `processor_balance_txns` to the connections table: existing tests and fixtures write placeholder connection ids (KI-045). Add them with a backfill once those fixtures use real rows.

Tests: SPEC-3-03-A2, A3, A4 in `crm/tests/integration/money/connections.test.ts`; A6 in `crm/tests/integration/isolation.test.ts`. A1, A5 and A7 to A10 are covered elsewhere or still pending as before.
