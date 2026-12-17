# S1 test cases

Each case names what happens and what must follow. Flow tests in `crm/tests/flow/` prove the portal side; a case with no test yet says so.

## Cases
- S1-C1: Given a web lead with stored SMS consent inside calling hours, expect one text and one call attempt, both allowed by the gate.
- S1-C2: Given the same `lead.created` delivered twice, expect one sequence run and one call job.
- S1-C3: Given a lead at 10 pm the contact's local time, expect the call deferred to the next allowed window, not dropped and not placed.
- S1-C4: Given a lead with no stored consent, expect a denied decision with `no_consent` and nothing sent.
- S1-C5: Given `OUTBOUND_ENABLED=false`, expect the call deferred with `outbound_disabled` and no provider call.
- S1-C6: Given the lead replies to the text, expect the remaining sequence steps cancelled.
- S1-C7: Given no recording disclosure for the tenant, expect no call and a `no_disclosure` note.
