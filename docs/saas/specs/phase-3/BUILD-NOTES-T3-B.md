# T3-B build notes

- Scope: adapters only (types, amount guard, Manual adapter, registry) in crm/src/server/payments/adapters/. No migration taken from 1175-1189: the connections table (spec migration 1161), routes, jobs and RLS belong to a later thread. Tests A2 to A7 and A9 (ledger offset) need that and T3-A's ledger.
- Contract suite lives in crm/tests/unit/money/payment-provider-contract.ts (spec says tests/contract/; vitest only includes tests/unit). Question for coordinator: move or widen the include.
- Stripe/Square/etc. adapters not built (DN-02, OQ-3-02).
