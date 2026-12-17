# S3 test cases

Each case names what happens and what must follow. Flow tests in `crm/tests/flow/` prove the portal side; a case with no test yet says so.

## Cases
- S3-C1: Given an inbound call with outcome `no_answer`, expect one text after the delay, allowed by the gate.
- S3-C2: Given the same caller misses the office twice inside the window, expect one text only.
- S3-C3: Given an outbound call with no answer, expect no text.
- S3-C4: Given the caller texts STOP during the delay, expect the text blocked with `opted_out`.
- S3-C5: Given the client's number is not approved for texting, expect a denied decision with `sms_not_approved`.
- S3-C6: Given a missed call at 11 pm the caller's local time, expect no text at night: it is held to the next allowed time if that falls inside the window, otherwise skipped with `quiet_hours`.
