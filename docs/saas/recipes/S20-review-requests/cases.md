# S20 test cases

Each case names what happens and what must follow. Flow tests in `crm/tests/flow/` prove the portal side; a case with no test yet says so.

## Cases
- S20-C1: Given a visit marked completed for a contact with text consent, expect one request after the delay.
- S20-C2: Given two visits for the same contact completed inside 90 days, expect one request only.
- S20-C3: Given a customer who complained during the job, expect the same request as everyone else.
- S20-C4: Given no review link saved, expect nothing sent and the reason `no_link`.
- S20-C5: Given `REVIEW_REQUESTS_ENABLED=false`, expect nothing sent.
- S20-C6: Given the same completion event delivered twice, expect one request row.
