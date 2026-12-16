# SPEC-1-06: Opt-out handling (STOP, START, HELP)

```
Module: Opt-out handling                  Spec id: SPEC-1-06
Phase: 1                                  Status: draft
PRD ids: F-74, F-30                       Known issues touched: KI-002
Depends on: SPEC-1-04, SPEC-1-05, DN-09   Amends: docs/SECURITY.md 3.3, INFORMATION-FLOW-MAP.md row C4
Approved by / date:
```

## 1. Purpose and non-goals
Make STOP, START and HELP behave correctly and per tenant, and make a carrier-level block become our block. Non-goals: free-text refusal detection beyond the existing review flag (the autonomy section sets the AI-contact rule), email unsubscribe (Phase 6), call opt-out (voice path).

## 2. Information flow
Row C4. Today [code]: `adapters/sms/keywords.ts` treats exact `stop, stopall, unsubscribe, cancel, end, quit` (trimmed, case-insensitive) as STOP and exact `help` as HELP. START, UNSTOP and YES are not recognised. On STOP the processor `applyInbound` calls `revokeConsent` (SMS channel, source `sms_keyword`, writes a `consents` row `kind='opt_out'`) for every matching contact, emits `consent.revoked`, and if there is no contact adds a `dnc_entries` row (`source='opt_out'`). It then sends one confirmation through `sendSms` with `replyToInbound`. HELP replies with business name and transfer number. Free-text like "don't text me" is only flagged for review plus a notification. Decision logic reads `canContact` (`consent/can-contact.ts`): newest consent row wins, `opt_out` self-sourced reads as `opted_out`.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| STOP | processor | `consents`, `dnc_entries` | Twilio reply | `replyToInbound` | `consent.revoked` |
| START | processor | `consents`, `dnc_entries.removed_at` | Twilio reply | `replyToInbound` | `consent.restored` [new] |
| HELP | processor | none | Twilio reply | `replyToInbound` | none |
| Carrier block (21610) | status processor | same as STOP | none | | `consent.revoked` |

## 3. Data model
Migration `1114_optout_keywords.sql` (Phase 1 range 1110-1139, BUILD-EXECUTION section 1b). Add `tenant_messaging_settings` (shared with 1-09, 1-11): `tenant_id PK`, `stop_reply text NULL`, `help_reply text NULL`, `start_reply text NULL` (null = built-in default), `treat_clear_refusal_as_opt_out bool NOT NULL DEFAULT false`. No change to `consents` columns. `consents.source` gains the values `sms_keyword_start` and `carrier_block` (it is free text, no CHECK listed in schema [code]). Rollback: drop the table; code reverts to built-in text.

Semantics decided here (to confirm with counsel, OQ-1-06-1):
- STOP words: the six existing plus `STOP ALL`, `OPT OUT`, `REVOKE` are not added (carrier standard list only). Exact-match rule stays so a sentence containing "stop" is not an opt-out.
- STOP is per tenant and per channel: it revokes SMS only; a person's phone call consent is untouched (SECURITY 3.3 as coded). The DNC entry for an unknown sender is per tenant, and the existing `canContact` DNC check applies to both calls and texts for phone channels [code], so an unknown number that texts STOP also blocks calls to that number for that tenant. Flag as OQ-1-06-2.
- START/UNSTOP: lifts only an opt-out. It inserts a new `consents` row copying the last `express_written` row's wording version with `source='sms_keyword_start'` if one existed before the opt-out; it sets `removed_at` on a number-level DNC entry whose source is `opt_out`. If the person never had express consent, START records the event, replies with the confirmation, and consent stays absent (no marketing text). Consent never carries over on contact merge [project rule].
- HELP replies with business name, contact number and "Reply STOP to opt out" [code text]; wording subject to counsel (DN-09).

## 4. Tenant isolation and RLS
Opt-out is written in the tenant mapped from the receiving number. A STOP to tenant A's number never touches tenant B's rows even if the same person is a contact there. `consents` and `dnc_entries` have RLS [code `0003`]. The settings table follows the standard policy. Test A1 below.

## 5. API surface
Keywords arrive through the SPEC-1-04 route. Admin: staff can edit the three reply templates (`messaging.settings` permission), preview them, and see the character count; templates must contain the business name and the words "STOP" (for HELP) and cannot contain links in v1. Manual opt-out and opt-in by staff continue through existing consent helpers (`consent/record.ts`: `revokeConsent`, `recordConsent`, `addDncEntry`).

## 6. Events and jobs
`consent.revoked` (existing), `consent.restored` (new v1 `{contactId, channel}`). Subscribers: automations pause (Phase 4), AI contact stop (SPEC-1-AUTO). Duplicate STOP: the `messages` unique key makes the second inbound a no-op [code `onConflictDoNothing`], so the reply is not sent twice.

## 7. Outbound and consent
The confirmation, START and HELP replies go through `sendSms` with `replyToInbound=true`, which keeps the kill switch, tenant, module, pause and approved-number checks and skips consent, DNC and quiet hours [code `gate.ts`]. One reply per inbound keyword per sender per 60 seconds (loop control, SPEC-1-AUTO attempt cap does not apply to these).

## 8. Flags and kill switches
No flag can disable opt-out processing. The reply can be suppressed by the global outbound switch; Twilio's own STOP confirmation covers it [K: depends on Messaging Service "advanced opt-out" setting; confirm in smoke, then decide whether our confirmation is redundant].

## 9. Provider contract
Add `isStart` to `VerifiedInboundSms`. Twilio performs default opt-out handling at carrier level and may block our replies to opted-out numbers with error 21610 [K]. Our processor must therefore treat 21610 on any send as a STOP signal (SPEC-1-05 A4). Keyword set is a constant in `adapters/sms/keywords.ts`, with unit tests.

## 10. UI states
Settings > Messaging > Replies: three text areas with live preview, character counter, "Reset to default". Contact page shows "Opted out of texts on <date> by replying STOP" plus a staff-only "Record opt-in" button that requires a written-consent upload or note. Inbox shows a system line "STOP received". Loading, error, no permission (read-only), module off, phone width as in SPEC-1-07.

## 11. Failure modes
| Failure | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Duplicate STOP | one opt-out | duplicate | n/a | | |
| Crash after storing message before consent write | none; both in one transaction | | | | |
| Provider down for reply | opt-out still recorded, reply missing | error log | job retry | | none needed |
| STOP from unknown number | DNC entry for that number | | | | staff can remove |
| Tenant suspended | opt-out still recorded | | | | |
| Contact has two numbers | opt-out applies to the contact | | | | |
| Timezone | n/a | | | | |

## 12. Security and privacy
Stores the keyword text and source, no new PII. Never delete opt-out evidence; offboarding exports it. `consents.ip` stays null for SMS.

## 13. Compliance
TCPA and CTIA opt-out rules; honour opt-out immediately and for all of that sender's traffic [K]. Enforcement point: `canContact` and gate. Counsel list (DN-09, KI-002): START restoring consent without a new written opt-in; DNC scope across calls and texts; wording of HELP; whether free-text refusal must be treated as opt-out.

## 14. Observability
Run kind `webhook.twilio.inbound` steps `keyword`, `consent`, `reply`. Metric: opt-outs per tenant per week. Alert: opt-out rate over 3 percent of sends [threshold to confirm].

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-1-06-A1 | integration | `twilio-sms.test.ts` | STOP to tenant A blocks sends from A only; tenant B's consent unchanged |
| SPEC-1-06-A2 | integration | same | START lifts the opt-out and logs `consent.restored` |
| SPEC-1-06-A3 | integration | same | START for a person who never consented leaves consent absent |
| SPEC-1-06-A4 | unit | `tests/unit/sms-keywords.test.ts` | six STOP words, START, UNSTOP, HELP match; "please stop" and "don't stop" do not |
| SPEC-1-06-A5 | integration | same | HELP reply contains business name and STOP instruction |
| SPEC-1-06-A6 | integration | same | provider error 21610 creates an opt-out |
| SPEC-1-06-A7 | integration | same | duplicate STOP sends one reply |
| SPEC-1-06-A8 | integration | `consent.test.ts` | a contact merge keeps the opt-out and carries no consent grant |

## 16. Acceptance
- SPEC-1-06-A1 An inbound STOP sets the opt-out for that tenant only, and no marketing text is sent afterward.
- SPEC-1-06-A2 START from the same number lifts the opt-out and is logged.
- SPEC-1-06-A3 START from a person who never gave consent does not create consent.
- SPEC-1-06-A4 Only the exact keywords opt out or opt in.
- SPEC-1-06-A5 HELP replies with the business name and how to stop.
- SPEC-1-06-A6 A carrier-level block error opts the contact out.
- SPEC-1-06-A7 A repeated STOP sends one confirmation.
- SPEC-1-06-A8 A contact merge keeps opt-outs and carries no consent.

## 17. Rollout and rollback
Migration 1114; code ships with outbound off; keyword tests in stub; real STOP and START in the smoke (Abdullah's phone). Rollback: revert code; opt-outs already written stay (they are safe).

## 18. Open questions
OQ-1-06-1 Counsel: START without fresh written consent. Blocks go-live (DN-09). OQ-1-06-2 DNC scope across calls and texts for unknown senders. OQ-1-06-3 Do we send our own confirmation or rely on Twilio's? Decide after smoke.
