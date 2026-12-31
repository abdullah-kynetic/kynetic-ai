# Message rules for the portal flows

Status: built on branch `feature/message-rules-flows`, draft PR, not merged, not deployed. All wording below is **draft wording for Abdullah to approve**. Nothing sends: `PROVIDER_MODE=stub` and `OUTBOUND_ENABLED=false` stay set, and every send still goes through the outbound gate.

Source: `Research/kynetic-free-tools-research.md` in the private kynetic-brain repo (branch `research/free-tools-2026-12-25`), "Do first" item 4, sections 1, 2, 4, 6 and 12.

## What this is

The proven message rules from the research, written into the portal's existing flow system as default templates, timing rules and stop rules. Speed to Lead and Missed Call Text Back are treated as one system (Abdullah's 12-25 decision). The recipe key `missed_call_textback` and its data are kept.

- Where the rules live: `crm/src/server/automations/message-rules.ts` (pure data and pure functions, no database, no provider).
- Where they are wired: the recipe registry, the worker, the missed-call service, review sending, referral sending, estimate reminders. See the table.
- How to read it: start with the table below, then the draft templates.
- How to check it: from `crm/`, `bun run test` (unit: `tests/unit/message-rules.test.ts`) and `bun run test:integration tests/integration/message-rules.test.ts tests/integration/t1d-messaging-autonomy.test.ts` (needs local Postgres, see `AGENTS.md` and the project tips).

## Each rule and where it is enforced

| Rule | Where it lives in code | Test |
|---|---|---|
| First missed-call text waits 5 to 30 seconds, default 5 | `MISSED_CALL_DELAY_SECONDS` in `message-rules.ts`; `missed-call/service.ts` (save check, read clamp, default); recipe field `delaySeconds` in `recipe-registry.ts`; migration 1630 (column check 5 to 30, default 5) | `message-rules.test.ts`, `t1d-messaging-autonomy.test.ts`, integration `message-rules.test.ts` |
| Landlines and unwanted callers get no text | `textEligibility` in `message-rules.ts`, called in `decideMissedCall` before any row is scheduled | unit and integration |
| Unknown or missing line type: no text, flagged for a person | same function; row gets `skip_reason=line_type_unknown` and `flagged_for_person=true` | unit and integration |
| Main line must forward to the tracking number | `MISSED_CALL_SETUP_CHECKLIST` in `message-rules.ts`, added as step `forward_main_line` to the new-client checklist when missed-call text-back is on (`admin/onboarding-steps.ts`) | unit |
| Reply on the lead's channel, timed follow-ups only until a reply | existing worker; follow-up delays in `SPEED_TO_LEAD_FOLLOWUP_DELAYS_MINUTES` | existing `automation-retries-m7.test.ts` plus integration |
| Stop on reply, booking, won, lost | `stopContactRuns` events in `worker.ts` (unchanged) | integration `message-rules.test.ts` |
| Stop on opt-out | STOP reply emits `consent.revoked`, which `CANCEL_EVENTS` in `worker.ts` cancels; the missed-call job also re-runs the gate and cancels | integration, `t1d` A6 |
| Caller chooses: text, message, or talk to the team | `parseCallerChoice`, `recordCallerChoiceFromReply` (record only, no AI voice change) | unit and integration |
| Human takeover stops automation | reuses `contacts.ai_paused_at`. `setAiPausedForContact(..., true)` now cancels active runs; the worker and the missed-call job check it before sending | integration |
| Owner summary after a missed-call conversation | `buildOwnerSummary`, `prepareOwnerSummary`: stored on the missed-call row for the portal. No email, no text, no phone number in it | unit and integration |
| Quiet hours apply to every planned step | `planSendTime` in `message-rules.ts`, used when the worker schedules the next step and when a missed-call text is planned. The gate remains the backstop | unit and integration |
| Missed-call text in quiet hours is held until the window opens, reason recorded | `hold_reason=quiet_hours` on the row; `processMissedCall` now always reschedules to the window opening (it used to skip when the next opening was past the window setting) | `t1d` A4, integration |
| Quote follow-up: at most four, stop on reply, opt-out, won, lost | `QUOTE_FOLLOWUP_MAX`; recipe `maxAttempts` capped at 4 (default 4). The worker stops a quote follow-up run at the saved `maxAttempts` (never above 4); a client with no saved setting, such as the shop, has no cap of its own, and the remodeler defaults hold four steps; stop events as above | unit |
| Quote follow-up starts friendly, gets more direct | `REMODELER_QUOTE_FOLLOWUP_STEPS` (draft, below) | unit |
| Estimate reminders 24 h and 2 h before | `ESTIMATE_REMINDER_OFFSETS_MINUTES`; the existing table default was already `{1440,120}` and is now named in code | unit |
| Review ask: only completed, not-yet-asked jobs | `reviewAskEligible` in the subscriber in `reviews/auto.ts`; the existing duplicate check handles "not yet asked" | unit and existing `review-auto.test.ts` |
| Unique tracked review link per customer | `trackedReviewLink` (same stored Google link plus an opaque per-request tag), used in `reviews/send.ts` | unit |
| At most one follow-up a day, one in total unless settings say otherwise | `reviewFollowUpAllowed`, `REVIEW_RULES` | unit |
| No review gating | `REVIEW_GATING_WORDS` check on the drafts; nothing reads a rating | unit, existing `shop-review-request-wording.test.ts` |
| Templates never hold a link | existing `templateProblem` (recipes) and `validateMissedCallBody`; the link is added by the sender | unit |
| Referral wording follows VIPS | `REFERRAL_VIPS_DRAFT_TEMPLATE` is now the default in `referral-requests/message.ts`; `referralWordingProblem` checks the order | unit |
| Referral timing: before the job ends or at completion | `REFERRAL_TIMING`; default wait after a job is now 0 days (was 14); migration 1630 | unit |
| Per-customer referral code | `referralCodeFor` (stable, from tenant and contact ids); added to the sent text in `referral-requests/send.ts` | unit |
| No reward, discount or payment wording | `REFERRAL_BANNED_WORDS` plus the existing guard test | unit |
| Nothing sends | gate unchanged; a processed missed call with `outboundEnabled: false` makes zero provider calls | integration |

Merge fields in step bodies: `{{firstName}}`, `{{businessName}}`, `{{serviceName}}`. The worker now fills them at send time (`renderStepBody`) and `checkSequence` in `editing.ts` allows only those three. Any other placeholder is still refused. Edits to live templates still go through the versioned approval flow in `editing.ts`.

## Draft templates (for Abdullah to approve)

These are examples, not live wording. Business names in tests are "Sample Remodeling Co." only.

**Missed call text (sent after 5 to 30 seconds)**
> Sorry we missed your call to {business}. How would you like to go from here? Reply TEXT to keep going by text, MESSAGE to leave us a message, or CALL to have our team call you. Reply STOP to opt out.

**Speed to Lead first text**
> Hi {{firstName}}, this is {{businessName}}. Thanks for reaching out about {{serviceName}}. When is a good time to talk? Reply STOP to opt out.

**Quote follow-up, remodelers (four steps, days counted from the quote)**
1. Day 2: Hi {{firstName}}, this is {{businessName}}. Just checking that your estimate came through. Happy to answer any questions. Reply STOP to opt out.
2. Day 5: Hi {{firstName}}, {{businessName}} here. Is there anything in the estimate you would like us to explain or adjust?
3. Day 9: Hi {{firstName}}, your estimate from {{businessName}} is still open. Are you planning to move ahead, or should we close it out?
4. Day 14: {{firstName}}, this is our last note about your estimate from {{businessName}}. Reply YES to schedule the work, or tell us if your plans changed.

The AA Auto Body steps in `quote-followup-steps.ts` are unchanged (five steps, original wording and timing, pinned by a test).

**Estimate visit reminder (24 h and 2 h before)**
> Hi {first_name}, a reminder that {business} is coming for your estimate on {when}.{prep} Need to change it? {link}

**Review ask (the sender adds the customer's tracked link)**
> Hi {{firstName}}, thank you for choosing {{businessName}}. If you have a minute, would you share your experience in a Google review? Reply STOP to opt out.

**Review follow-up (one at most, same wording for everyone)**
> Hi {{firstName}}, a quick reminder from {{businessName}}. A short Google review helps a small team a lot. Thank you either way.

**Referral ask (VIPS: value, important, permission, suggest; the code line is added by the sender)**
> Hi {first_name}, it was a pleasure finishing your project with {business}, and we are glad it turned out well. Referrals matter a lot to a company our size. Is it okay if I ask you something? Is there someone I can reach out to, like a neighbor, a friend or family member planning a kitchen, bath or basement project? If you pass along our name, mention code KR-XXXXXXXX so we know who sent them.

## What changed in the database (migration 1630, not applied anywhere)

- `contacts.phone_line_type` (mobile, voip, landline, unknown; empty counts as unknown).
- `tenant_missed_call_settings.delay_seconds`: existing rows are moved into 5 to 30, the check becomes 5 to 30, default 5.
- `missed_call_textbacks`: `hold_reason`, `caller_choice`, `flagged_for_person`, `owner_summary`, `owner_summary_at`.
- `referral_request_settings.min_days_since_job` default 0 (saved settings are kept).

Recipe change: `missed_call_textback` now has `delaySeconds` (5 to 30, default 5) in place of `delayMinutes`. An old stored `delayMinutes` is dropped when read. The recipe key is unchanged.

## Open items and decisions for Abdullah

1. **Nothing fills `phone_line_type` yet.** Until something does, every caller counts as unknown, so no missed-call text is planned and each call is flagged for a person. That is the safe default from the rules. A free source (the call data the phone provider already returns, or a manual field) needs a decision. A paid lookup was not added.
2. **VoIP lines are allowed for texts.** The research says "filter landlines". Say so if VoIP should be treated as unknown instead.
3. **Caller choice is recorded from the first clear reply** (TEXT, MESSAGE or CALL, within 24 hours of a sent missed-call text) by `missed-call/caller-choice.ts`, called from the inbound text handler in `messaging/twilio-events.ts`. Record only. A CALL reply also flags the call for a person. What the team does with the choice is not built.
4. **Owner summary has no screen yet.** It is stored on the missed-call row. A portal view is a separate change.
5. **Review click tracking.** The tracked link is unique per customer, but counting clicks needs a redirect route that does not exist. Today the link is the stored Google link with an opaque tag.
6. **Review follow-up sender.** The rules and draft text exist and are tested; no follow-up job is built, so nothing follows up yet.
7. **Remodeler quote steps are not seeded into any client.** They are defaults in code. Putting them on a client goes through the approval flow in `editing.ts`.
8. **Referral code lookup.** The code is derived and added to the text. There is no screen or inbound field that matches a code back to a customer yet.
9. **Counsel.** `needsCounsel` flags on recipes are unchanged. Wording that goes to real people still waits on the counsel review (KI-002) and on Abdullah's yes.
10. **Known unrelated failure.** The `ai_daily_cap` integration test (KI-051, fixed by PR #455) is not part of this change.
