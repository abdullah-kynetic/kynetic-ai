# Spec approvals (Abdullah)

## 2026-12-15 evening PT: Phase 2 and Phase 5 specs approved as written
Abdullah: "Phase 2 and 5 specs approved as written, so finalize them." Finalized as follows. Every open question in `phase-2/OPEN-QUESTIONS.md` and `phase-5/OPEN-QUESTIONS.md` takes the **assumed default or recommendation stated in that file**, except the items below that depend on a live fact or an action only Abdullah can take. Build threads read the default from the question file and do not stop for it.

### Phase 2 (SPEC-2-01 to 2-11)
- Approved with defaults: OQ-5, OQ-6 (Turnstile off in v1), OQ-7, OQ-8, OQ-9 (Cal.com adapter kept behind `CALCOM_SYNC_ENABLED`), OQ-10, OQ-11, OQ-12, OQ-13, OQ-14, OQ-17 (DN-01 answered 2026-12-10: own scheduler first, Cal.com optional behind a flag).
- Still needs a live fact or Abdullah's action, so it blocks only the named step: OQ-1 and OQ-2 (read-only checks on the staging copy; block go-live of 2-01 only), OQ-3 (Google OAuth app creation; blocks 2-05 only), OQ-4 (Business Profile API access request; blocks 2-08 part B only), OQ-15 (Caddy version check; blocks the Caddy part of 2-10 only), OQ-16 (Kynetic booking address; default `book.kyneticai.com`, DNS needs a named yes).

### Phase 5 (SPEC-5-01 to 5-07)
- Approved with recommendations: OQ-5-01, 5-02, 5-04 (add a message category to the gate before Phase 6; surveys need SMS consent until counsel says otherwise), 5-05, 5-07, 5-08, 5-09 (database functions only, no server change), 5-10, 5-12, 5-13, 5-14, 5-15, 5-16, 5-17, 5-18, 5-19.
- Counsel-gated: OQ-5-03 and OQ-5-06 (consent wording) block only the first live form on a real client tenant; they follow DN-09 (counsel after the Phase 1 design).
- OQ-5-11: images only until a client needs PDFs (a ClamAV server change would need a named yes).

## 2026-12-15 evening PT: Phases 1, 3, 4, 6, 7
Specs are merged but not individually approved. Abdullah allowed code and tests to start for every phase whose specs are merged, with the standing guardrails, so threads may build them. A spec question that contradicts `DECISIONS-NEEDED.md` still stops that thread for a decision.
