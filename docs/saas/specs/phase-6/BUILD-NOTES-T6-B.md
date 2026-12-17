# T6-B build notes: email editor and sequences (part 1, backend)

Branch `claude/project-thread-l40h75`. Migration `1380_email_templates_and_step_links.sql`. New optional env `EMAIL_LINK_SECRET` (click tracking stays off without it). Nothing deployed, no provider called; tests use in-memory fakes.

## Where things are
| Area | Files |
|---|---|
| Blocks, checks, contrast | `crm/src/server/email/template-blocks.ts` |
| Renderer (600 px tables, plain text, footer, tracked links) | `crm/src/server/email/template-render.ts` |
| Saved templates, preview, test send | `crm/src/server/email/templates.ts`, starters in `starters.ts` |
| Tracked links | `crm/src/server/email/link-token.ts`, `clicks.ts`, route `crm/src/app/l/[token]/route.ts` |
| Sequence email step | `crm/src/server/email/sequence-step.ts`, used by `automations/worker.ts` and `service-api/messages-send.ts` |
| Exit events (unsubscribe, suppression) | `crm/src/server/email/exit-events.ts`, `unsubscribe.ts`, `events.ts`, cancel subscribers in `automations/worker.ts` |

## Where the build differs from the spec text
1. Migration number is 1380, not 1103 (the 1100 range was used up long ago).
2. `automation_steps` had no `config` column; 1380 adds `config jsonb` and a `cancelled` run status.
3. There is no `email:send` scope. A template step over HTTP needs only `messages:send`, the same as other sends, plus `runId` and `stepKey`; the idempotency key is still required.
4. Marketing sequence steps reuse `EMAIL_BROADCASTS_ENABLED` as the marketing switch (the Q-13 rename is not done). With it off a marketing step is denied `email_marketing_off` and the run fails.
5. A template's kind must match the step's stream (a marketing template cannot go out on the system stream).
6. `consent.revoked` cancels every active run for the contact, whatever the channel.
7. A deleted or archived template mid-run fails the run with `email_template_not_found`. The owner is not notified yet (open question 2).
8. The test send does not go through the outbound gate because it goes to the signed-in person, not a contact. It honors `OUTBOUND_ENABLED` outside stub mode and is never a `messages` row.
9. The gate applies quiet hours to phone channels only, so SPEC-6-03-A5 is tested on the step outcome rule (a deny with `retryAt` reschedules) rather than through a real quiet-hours deny.
10. A step whose message row is still `queued` (another call is sending it) answers `step_in_progress` with a retry a minute later, never "sent". Only the per-step unique index counts as a replay; any other duplicate-key error is a real failure.

## Not done
- Screens (template list, editor with sandboxed preview, keyboard block moves) and SPEC-6-05-A10 (axe and keyboard e2e). Planned as T6-B part 2.
- Service scopes `email:templates:read|write` and the MCP tool `list_email_templates` (part 2).
- The 13-month click retention job (clicks are kept until then; no deletion yet).
- An image upload block control (the image block takes a URL and required alt text today).
- A message stuck in `queued` after a crash between saving and sending is retried as "in progress" forever (KI-053).

## Open questions for Abdullah
1. Should the marketing switch for sequences get its own flag instead of `EMAIL_BROADCASTS_ENABLED` (Q-13)?
2. When a template is deleted while runs still use it, should the owner get a notification, or is the failed run on the automation screen enough?
3. Should `consent.revoked` for SMS also stop email sequences (today it stops every run for the contact)?
