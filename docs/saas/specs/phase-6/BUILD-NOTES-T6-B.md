# T6-B build notes: email editor and sequences

Branch `claude/project-thread-l40h75`. Migration `1380_email_templates_and_step_links.sql`. New optional env `EMAIL_LINK_SECRET` (click tracking stays off without it). Nothing deployed, no provider called; tests use in-memory fakes.

## Where things are
| Area | Files |
|---|---|
| Blocks, checks, contrast | `crm/src/server/email/template-blocks.ts` |
| Renderer (600 px tables, plain text, footer, tracked links) | `crm/src/server/email/template-render.ts` |
| Saved templates, preview, test send | `crm/src/server/email/templates.ts`, starters in `starters.ts` |
| Tracked links | `crm/src/server/email/link-token.ts`, `clicks.ts`, route `crm/src/app/l/[token]/route.ts` |
| Sequence email step | `crm/src/server/email/sequence-step.ts`, used by `automations/worker.ts` and `service-api/messages-send.ts` |
| Screens (part 2): list, editor, preview | `crm/src/app/dashboard/email/templates/` (`page.tsx`, `[id]/page.tsx`, `[id]/editor.tsx`, `actions.ts`) |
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
11. Part 2: only the owner and admins change templates or send a test. Staff and VAs see the list and editor read-only with the "only the account owner can change them" banner (the spec allows staff to send a test).
12. Part 2: there is no autosave. The "Draft saved 10:42" chip shows the last manual save and "Unsaved changes" shows until the next one, so a half-typed block never lands in a running sequence.
13. Part 2: at phone width the editor stacks into one column with each block in an open/close section, and the preview sits full width under the blocks instead of in a full-screen overlay. The Desktop/Phone switch changes the preview width on any screen.
14. Part 2: the screens are reached by address (`/dashboard/email/templates`); there is no menu entry yet, the same as broadcasts, until the menu question from T6-D is answered.

## Follow-ups (Phase 6 email follow-ups thread, 2026-12-17)
- Read-only service route `GET /api/service/email/templates` (`kind`, `limit`), scope `email:templates:read` in its own group "Email templates (read only)", MCP tool `list_email_templates`. Names, subjects, preview text, version, block count and last change; no blocks. Archived templates are left out. Needs the `email_marketing` module. Test: `crm/tests/integration/email-templates-service.test.ts`.
- `email:templates:write` is not added: like broadcasts (Q-9), saving or sending a template stays in the portal until Abdullah says otherwise.
- Clicks older than 13 months are deleted by the daily retention purge (`crm/src/server/retention/purge.ts`, count `emailClicksDeleted`, recorded in the per-client `retention.purge` audit row).

## Not done
- An image upload block control (the image block takes a URL and required alt text today).
- A message stuck in `queued` after a crash between saving and sending is retried as "in progress" forever (KI-055).

## Open questions for Abdullah
1. Should the marketing switch for sequences get its own flag instead of `EMAIL_BROADCASTS_ENABLED` (Q-13)?
2. When a template is deleted while runs still use it, should the owner get a notification, or is the failed run on the automation screen enough?
3. Should `consent.revoked` for SMS also stop email sequences (today it stops every run for the contact)?
4. Should staff (not only the owner and admins) be able to change templates and send themselves a test?
5. Should an agent ever be able to save or change a template over the API or MCP (`email:templates:write`)? Today it can only list them.
