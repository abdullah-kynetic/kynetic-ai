# SPEC-1-21: A2P 10DLC status tracking per client brand

Migration 1460. Status only. The registration itself is done by hand in Twilio; this adds no provider call. The client page and the setup checklist page show brand and campaign status in plain words that never say texting is on.

| Id | Kind | Test | Acceptance |
|---|---|---|---|
| SPEC-1-21-A1 | integration | `a2p-tracking.test.ts` | A client with no row reads as not started on brand and campaign. |
| SPEC-1-21-A2 | integration | `a2p-tracking.test.ts` | Allowed moves: not_started to submitted, submitted to approved or rejected, rejected to submitted. Approved is final. |
| SPEC-1-21-A3 | integration | `a2p-tracking.test.ts` | Submitting stamps the submitted date; an illegal jump is refused and changes nothing. |
| SPEC-1-21-A4 | integration | `a2p-tracking.test.ts` | A rejection needs a reason (5 to 500 characters); resubmitting clears the reason and decided date. |
| SPEC-1-21-A5 | integration | `a2p-tracking.test.ts` | The campaign cannot be submitted or approved before the brand is approved (service and database check). |
| SPEC-1-21-A6 | integration | `a2p-tracking.test.ts` | Only a Kynetic admin changes it; the database also refuses other roles. |
| SPEC-1-21-A7 | integration | `a2p-tracking.test.ts` | A client reads only its own row; every change is audited as `a2p_tracking.changed`. |
| SPEC-1-21-A8 | integration | `a2p-tracking.test.ts` | Tracking never changes `phone_numbers.a2p_status`; the gate keeps returning `sms_not_approved` and no provider is called. |
