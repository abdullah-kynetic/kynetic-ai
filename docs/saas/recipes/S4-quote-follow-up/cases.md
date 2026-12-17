# S4 test cases

Each case names what happens and what must follow. Flow tests in `crm/tests/flow/` prove the portal side; a case with no test yet says so.

## Cases
- S4-C1: Given a deal moved to "Quoted" by staff, expect one enrollment and the first step due on day 1.
- S4-C2: Given the customer replies after step 1, expect steps 2 to 4 cancelled.
- S4-C3: Given the customer books a site visit, expect the waiting steps cancelled.
- S4-C4: Given the deal is marked lost, expect the waiting steps cancelled.
- S4-C5: Given a deal moved to "Quoted" through the service API, expect no enrollment.
- S4-C6: Given a contact with no SMS consent, expect each step denied with `no_consent` and nothing sent.
- S4-C7: Given a commercial deal moved to "Bid submitted", expect no enrollment today (open question 2).
