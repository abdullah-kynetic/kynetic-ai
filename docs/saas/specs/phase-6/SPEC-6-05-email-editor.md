# SPEC-6-05 Email editor

```
Module: Email editor, templates, preview, link tracking   Spec id: SPEC-6-05
Phase: 6                          Status: draft
PRD ids: F-30                     Known issues touched: none new
Depends on: SPEC-6-01             Amends: none
Approved by / date:
```

Code facts: today email bodies are plain text wrapped in `<p>` with `escapeHtml` (`messaging/email.ts`); no template or editor exists [code].

## 1. Purpose and non-goals
A block editor producing safe, responsive HTML plus a plain-text part, reusable templates, in-app previews, and click tracking the tenant can turn off.

Resend can also track opens and clicks per domain, but only when a verified tracking subdomain is set on the domain (confirmed); v1 uses our own click redirect instead, so tracking works without extra DNS and stays under our per-tenant opt-out. Decision 2026-12-16 (Q-24): keep our own redirect; revisit Resend tracking only if a client needs it.

Non-goals: raw HTML upload (v1 refuses); drag-and-drop absolute positioning; image hosting beyond R2 uploads; third-party client rendering previews (Litmus-style, OPEN Q-14); open-pixel tracking by default.

## 2. Information flow
Rows E-19..E-21: author saves template (`email_templates`) -> render function produces html + text at schedule/send time -> links rewritten to tracked redirects when tracking on -> click hits `/l/[token]` and records `email_clicks`.

## 3. Data model
Migration `1103_email_templates_and_step_links.sql (one file with SPEC-6-03)` (provisional).
`email_templates`: id, tenant_id, name, kind check in ('marketing','system'), subject, preheader, blocks jsonb (ordered list; block types: heading, text, image, button, divider, spacer, columns2, footer), version int, archived_at, created_by, timestamps; unique (tenant_id, name) where archived_at is null. Block JSON validated with zod; text blocks hold a restricted inline set (bold, italic, link, line break), never raw HTML.
`email_clicks`: id, tenant_id, message_id, contact_id, url, clicked_at, user_agent_class text (human, bot, apple_proxy), ip_hash; index (tenant_id, message_id). Link tokens stateless HMAC like 6-04 (`EMAIL_UNSUB_SECRET` reused or `EMAIL_LINK_SECRET`, Q-15) encoding message id and a link index; target URL looked up from the message's frozen render map `messages.link_map jsonb` (new column) so tokens cannot be forged into open redirects.
Tenant setting (in `tenant_modules.config` for `email_marketing`): `track_clicks` boolean default true, `track_opens` boolean default false.
Backfill none. Rollback: drop tables and `messages.link_map`.

## 4. Tenant isolation and RLS
Forced RLS on both tables. Redirect route runs `withTenant` from token. Tests: `SPEC-6-05-A7` (A cannot read/write B's templates or clicks; token for A's message cannot resolve B's URL).

## 5. API surface
Server actions: `saveTemplate` (idempotent by id+version), `archiveTemplate`, `renderPreview` (returns html/text for given width and mode light/dark, sanitized), `sendTestEmail` (to signed-in user only, system stream). Public: GET `/l/[token]` 302 to target only if the URL scheme is http(s) and host appears in the message's link map; HEAD and bots recorded as non-human. Scopes `email:templates:read|write`. MCP: `list_email_templates` read-only.

## 6. Events and jobs
Event `email.link_clicked` (tenantId, messageId, contactId) for engines (e.g., tag on click) only if tracking is on; `email.template_saved`. No queues; render is synchronous (size limit 100 KB html, 200 blocks).

## 7. Outbound and consent
Editor sends nothing except `sendTestEmail`, which goes only to the signed-in staff or owner address on the system stream, through the gate-wrapped sender with a purpose `test` and does not count toward marketing caps; it still honors `OUTBOUND_ENABLED` (in stub it lands in the fake provider and shows in-app). Rendering always adds the unsubscribe footer and address for the marketing kind; a marketing template cannot remove the footer block.

## 8. Flags and kill switches
Module `email_marketing`; `EMAIL_MARKETING_ENABLED` for sending; editor available when module is on even if sending flag is off (build and preview only). Tracking settings are per tenant; when `track_clicks` is false links stay direct.

## 9. Provider contract
No provider calls except the test send. Render is pure code (`crm/src/server/email/render.ts`, new), so the stub and live paths are identical. Plain-text part generated from blocks, not by stripping html.

## 10. UI states
Screens: Templates list, Editor (blocks column, canvas, preview with Desktop/Phone and Light/Dark toggles).
Loading skeleton; Empty "No templates yet. Start from a ready-made layout." (3 starters: announcement, offer, review request); Error "Could not save. Your changes are kept on this page."; Partial (autosaved draft chip "Draft saved 10:42"); Success toast "Saved"; No permission read-only banner; Module off message as 6-01; Flag off banner "Sending is off in this environment; you can still edit and preview."; Phone width: editor switches to a stacked one-column with blocks as an accordion and a full-screen preview. Accessibility: every block control keyboard operable, image blocks require alt text (save blocked with message "Add a description of this image"), contrast checker warns on button colors below 4.5:1. Inline preview is a sandboxed iframe, no scripts.

## 11. Failure modes
| Fails | Result |
|---|---|
| Save conflict (two editors) | version mismatch, "Someone else changed this. Review their changes" |
| Image upload fails | block shows error, retry |
| Huge html | refused with size message |
| Unsafe link (javascript:) | refused at validation |
| Tracking redirect to unknown host | 404 |
| Bot prefetch clicks | classified non-human, excluded from counts |
| Clock | n/a |

## 12. Security and privacy
All user text escaped; links validated (https/http/mailto/tel); redirect only from stored map. Clicks keep hashed IP only; no open-pixel by default (privacy, Apple Mail Privacy Protection makes opens unreliable [K]). Retention clicks 13 months. No secrets.

## 13. Compliance
Footer address and unsubscribe locked into marketing renders (6-04). Tracking disclosure line added to the tenant's privacy page text suggestion (counsel, KI-002).

## 14. Observability
Counts: renders, test sends, clicks per template. Admin: none beyond broadcast report.

## 15 and 16. Acceptance and test plan
| Id | Acceptance | Level / file |
|---|---|---|
| SPEC-6-05-A1 | Every render includes a plain-text part that contains the same links and the unsubscribe URL | unit, `crm/tests/unit/email-render.test.ts` |
| SPEC-6-05-A2 | A marketing template cannot be saved or rendered without the footer block | unit |
| SPEC-6-05-A3 | Text containing `<script>` or `javascript:` links renders escaped or is rejected | unit |
| SPEC-6-05-A4 | With `track_clicks` off, rendered links are the original URLs; on, they use `/l/` tokens | unit |
| SPEC-6-05-A5 | `/l/[token]` redirects only to a URL in the message's link map; a tampered token returns 404 | integration |
| SPEC-6-05-A6 | A bot user agent click is recorded as non-human and not counted | unit |
| SPEC-6-05-A7 | Cross-tenant isolation for templates, clicks and token resolution | isolation |
| SPEC-6-05-A8 | A test send goes only to the signed-in user's address, via the system stream | integration |
| SPEC-6-05-A9 | Image block without alt text cannot be saved | unit |
| SPEC-6-05-A10 | Editor and preview pass axe at 1280 and 390 px; keyboard-only can add, move and delete a block | e2e |
| SPEC-6-05-A12 | Image upload for image blocks (2026-12-23, S3-08): PNG, JPEG or WebP by real bytes, max 2 MB, SVG and GIF refused, metadata stripped, stored under `<tenant>/email-images/<uuid>.<ext>`, public GET `/api/email-images/<tenant>/<file>` serves only that tenant's files; stub store in test | unit, `crm/tests/unit/email/template-images.test.ts` |
| SPEC-6-05-A11 | A snapshot test of the three starter layouts matches approved HTML (no breakage at 600 px width) | unit |

## 17. Rollout and rollback
Migration -> deploy (module off) -> staff review of starters. Real-client rendering check manual: open a test send in Gmail, Apple Mail and Outlook once, screenshots recorded (manual with evidence). Rollback: flag/module off; tables inert.

## 18. Open questions
Q-14 (client previews), Q-15 (link secret name), Q-16 (image storage path under R2 documents).
