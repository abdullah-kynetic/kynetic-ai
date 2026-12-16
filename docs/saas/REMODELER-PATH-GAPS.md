# Residential remodeler path: gap list (P0-19)

Date: 2026-12-16. Method: read of the flow registry (`crm/tests/flow/flow-registry.ts`) against `REMODELERS-NICHE-SPEC.md` steps S1, S3, S5, S4, S20. No end-to-end stub run was done in this pass; each gap below comes from the flow rows, not from a live walk. Feeds Phase 1 and 2 specs.

| Step | Path | Flow rows | State | Gap |
|---|---|---|---|---|
| S1 | Web lead to first response | A1, A2, A3, A5 | Intake PROVEN; instant call and text OFF (OUTBOUND_ENABLED) | No per-client sending number (C5); no public form (Phase 5) |
| S3 | Missed-call text | C6 | Not built | KI-048; Phase 1 SPEC-1-08 |
| S5 | Booking | D1, D2, D4, D5 | Staff booking PROVEN; availability untested; no public page, no reminders | KI-048, KI-049; Phase 2 |
| S4 | Quote follow-up cadence | F1, F2, G3 | Automation gating PROVEN; no quotes object | Phase 3 quotes; cadence copy edit proven (F3) |
| S20 | Review request to every customer | E1, E3, E4 | Request send PROVEN with flag off; no star filter in code; no review feed | E4 not built (Phase 2) |

Nothing here changes code. Each gap already has a KI id or a phase spec.
