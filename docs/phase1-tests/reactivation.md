# Reactivation

Job: a one-time campaign to old leads that have documented consent. Code: `crm/src/server/automations/reactivation.ts` (`launchReactivation`); registry entry `reactivation` (`needsCounsel: true`, 10 contacts per day by default). Decision 2026-12-23: documented consent is required only for reactivation (SPEC-PR-04). There is no recipe folder for it yet, so rows come from the code and specs.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| react-R1 | Only consented contacts are enrolled | Every enrolled contact passed `canContact(..., purpose 'reactivation')`; others counted as blocked, none sent | Blocked reasons are listed per batch | exists in part: `tests/integration/gate-matrix.test.ts`; batch test to build |
| react-R2 | Consent is never inferred | A contact with no consent row is blocked even if imported with the batch | Import screen warns before launch | to build |
| react-R3 | Opt-outs and DNC carry over | An opted-out or DNC contact is never enrolled | Merge of two contacts keeps the opt-out | exists in part: gate matrix; merge case to build |
| react-R4 | Counsel review blocks enabling | Recipe cannot be enabled while `needsCounsel` is open (KI-002) | Owner sees why it is locked | exists: `tests/integration/recipe-settings.test.ts` |
| react-R5 | Audience needs a source | Launch with neither `importedSource` nor `importBatchId` is rejected | Error names the missing field | to build: schema test |
| react-R6 | No double enrollment | Re-launching the same audience does not create a second active run per contact | Counts reported match the first launch | to build |
| react-R7 | Daily cap | No more than `maxContactsPerDay` contacts get a first message in a day | Cap shown on the batch | to build: fixed clock |
| react-R8 | Kill switch and quiet hours | With `OUTBOUND_ENABLED=false` nothing is sent; quiet hours defer | Deferred steps resume in window | exists: `outbound-bypass.test.ts`; sequence case to build |
| react-R9 | Staff flag on the proposal | Reactivation selected without consent confirmation shows the flag; never blocks (SPEC-PR-04 A1 to A4) | Catalog screen reads "Needs documented consent" | exists: `tests/integration/phase1-catalog.test.ts` |
| react-R10 | Audit trail | Launch writes an audit row with requested, eligible, enrolled, blocked counts | Counts reconcile | to build |

## Open points
- Reactivation has no recipe folder or evaluation cases. Writing `S?-reactivation` under `docs/saas/recipes/` would give it C-cases.
- Launching loads old lists. Per the guardrails, that needs Abdullah's yes and counsel review before any real use.
