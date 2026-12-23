# SPEC-3-04: Quotes and estimates

```
Module: Quotes and estimates           Spec id: SPEC-3-04
Phase: 3                               Status: draft
PRD ids: none yet                      Known issues touched: none
Depends on: SPEC-3-03, SPEC-3-07 (for the deposit link only)   Amends: REMODELERS-NICHE-SPEC S8, NICHE-SYSTEMS-SPEC S8
Approved by / date:
```

Shared conventions: `INDEX.md`. First niche: residential remodelers (DN-08 as changed 2026-12-15).

## 1. Purpose and non-goals

A client builds a quote from line items, sends a link to their customer, the customer views it and accepts with a recorded signature, and the accepted quote becomes an invoice or a deposit request (SPEC-3-05, 3-06). Non-goals: no price book or default prices (DN-19 and per-client pricing are typed); no e-signature that claims legal equivalence beyond a recorded acceptance (counsel, OQ-3-05); no AI-written price; no automatic send; no commercial retainage or progress-billing (later extension, section 17); no change orders in v1 (they are a new quote linked to the original: `parent_quote_id`).

## 2. Information flow

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Create or edit draft | client staff | `quotes`, `quote_lines` | none | module `quotes` | `quote.drafted` |
| Send (human click) | client staff | `quotes.status=sent`, token row | email or SMS through gate | `outbound/gate.ts`, `QUOTES_SEND_ENABLED` | `quote.sent` |
| Customer opens link | public page | `quote_views` | none | none | `quote.viewed` |
| Customer accepts | public page | `quote_acceptances`, `quotes.status=accepted` | none | none | `quote.accepted` |
| Convert | service on accept or staff click | `invoices` or `payment_schedules` | none | SPEC-3-05/06 | `quote.converted` |
| Expire | daily job | `quotes.status=expired` | none | none | `quote.expired` |

## 3. Data model

Migration `1164_quotes.sql`.

`quotes`: `id`; `tenant_id`; `number text not null` unique `(tenant_id, number)` generated per tenant sequence (`Q-0001`), `contact_id uuid null` (fk contacts), `deal_id uuid null`, `parent_quote_id uuid null`, `title text not null`, `status text not null default 'draft'` check in (`draft`,`sent`,`viewed`,`accepted`,`declined`,`expired`,`void`), `currency` (USD), `subtotal_minor`, `tax_minor`, `total_minor` (all bigint, check totals equal sum of lines), `tax_label text null`, `valid_until date null`, `terms_text text null`, `terms_hash text not null` (sha256 of terms at send), `sent_at`, `accepted_at`, `created_by`, `created_at`, `updated_at`, `deleted_at`.

`quote_lines`: `id`, `tenant_id`, `quote_id`, `position int`, `description text not null`, `quantity numeric(12,3) not null check > 0`, `unit_price_minor bigint not null check >= 0`, `line_total_minor bigint not null` (computed in service, rounding half up to the cent per line), `taxable boolean not null default false`, `optional boolean not null default false`. Rounding rule: line total = round(quantity x unit price); tax = round(sum of taxable lines x rate) with rate typed per quote (no tax table assumed, SPEC-3-10).

`quote_links`: `id`, `tenant_id`, `quote_id`, `token_hash text unique` (sha256 of a 32-byte random token; the plain token only appears in the sent URL), `expires_at`, `revoked_at`.

`quote_acceptances`: `id`, `tenant_id`, `quote_id unique`, `accepted_name text not null`, `accepted_email text null`, `ip inet`, `user_agent text`, `terms_hash text not null`, `total_minor_at_accept bigint not null`, `accepted_at`. Insert-only (REVOKE UPDATE, DELETE). `quote_views`: `id`, `quote_id`, `tenant_id`, `viewed_at`, `ip_hash`.

Backfill none. Rollback: drop tables in reverse order.

## 4. Tenant isolation and RLS

All tables by `tenant_id`; client staff with permission `quotes` read and write their tenant; partners and VAs by existing permission rules. Public pages use no session: they call SECURITY DEFINER functions `quote_public_view(token)` and `quote_public_accept(token, ...)` that look up by `token_hash`, return only that quote's customer-safe fields, and never return other rows. Tests: client A cannot read B quotes; a token for quote 1 cannot open quote 2; `quote_acceptances` UPDATE and DELETE fail.

## 5. API surface

| Route | Auth | Notes |
|---|---|---|
| `GET/POST /api/quotes`, `GET/PATCH /api/quotes/[id]` | client user `quotes` permission; service scope `quotes:read` or `quotes:write` | drafts only editable; sent quote edits create a new revision (void and reissue) |
| `POST /api/quotes/[id]/send` | client user session (human); service tokens refused | `{channel:'email'|'sms'}`; 409 not draft or no lines; passes the gate; idempotent per `(quote id, revision)` |
| `POST /api/quotes/[id]/void` | client user | |
| `GET /q/[token]` page and `GET /api/public/quotes/[token]` | public, token, rate limit 30/min per IP, 404 on bad or expired | records a view |
| `POST /api/public/quotes/[token]/accept` | public, token, 5/min per IP | `{name, email?, agree:true}`; 409 already accepted or expired; 410 voided |
| `POST /api/public/quotes/[token]/decline` | public | `{reason?}` |
| MCP `list_quotes`, `get_quote` (read), `create_quote_draft` (drafts only) | scopes | cannot send |

Idempotency: accept twice returns the first acceptance.

## 6. Events and jobs

Events v1: `quote.drafted|sent|viewed|accepted|declined|expired|converted`. Subscribers: notify the creator on viewed and accepted (idempotent per quote and event); on `accepted` the converter (below). Queue `quote.expire` daily at 02:00 tenant-local (fanout) marks `sent` or `viewed` quotes past `valid_until` as `expired`. Conversion is not automatic: on acceptance the owner sees "Create invoice" or "Request deposit" with schedule defaults from SPEC-3-06; auto-convert is a per-tenant setting `quotes.auto_convert`, default ON since 2026-12-23 (Abdullah): an accepted quote makes a draft invoice, never issued or sent; set false to stop it.

## 7. Outbound and consent

Send passes `outbound/gate.ts` with module key `quotes` (new key in `OutboundModule`). Channels: email or SMS to the quote's contact. SMS requires a consent record for the contact and respects quiet hours (8 am to 9 pm plus state rules, which the gate already enforces; a quote sent outside quiet hours is queued until open). A quote is a response to the customer's own request, which supports a transactional basis, but the gate still decides; where it refuses, the screen shows the refusal reason and nothing is sent. Reminders about unanswered quotes are collections-adjacent sequences and live in SPEC-3-09/Phase 4, not here.

## 8. Flags and kill switches

`QUOTES_SEND_ENABLED` default false (and `OUTBOUND_ENABLED` must be true as always); module key `quotes` per tenant default off; token links can be revoked per quote. Turn-on: Abdullah per client.

## 9. Provider contract

No payment provider call except the optional deposit link created at conversion (SPEC-3-06). Delivery uses the existing email and SMS adapters in stub mode in tests. Provider failure on send: quote stays `draft`, error shown, nothing marked sent.

## 10. UI states

Screens: Quotes list, Quote editor, Public quote page.

| State | Editor / list | Public page |
|---|---|---|
| loading | skeleton | skeleton |
| empty | "No quotes yet. Create your first." | n/a |
| error | "Could not save. Your changes are kept." | "This quote link is not valid." |
| partial | totals recompute pending: Save disabled | |
| success | status chip, Send button | Accept form: name, checkbox "I agree to these terms", total shown, Accept button |
| no permission | hidden | |
| module off | "Quotes are not switched on." | page shows "This quote is no longer available." |
| flag off | Send disabled with reason | |
| expired | chip Expired | "This quote expired on DATE. Contact BUSINESS." |
| already accepted | | "You accepted this quote on DATE." |
| phone width | line items as cards; public page single column, Accept button 44 px and sticky | |

Public page shows the client's brand (existing branding), never other customers, never internal notes. WCAG 2.2 AA.

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Send provider down | draft remains, error | `quote.send_failed` | manual retry | warn | resend |
| Gate refuses | refusal reason shown | gate decision row | none | none | fix consent or wait for quiet hours |
| Double accept click | one acceptance | idempotent | | | |
| Worker crash during conversion | owner button still available | | queue | none | click again, idempotent |
| Quote edited after send | blocked, "Void and reissue" | | | | |
| Token guessing | 404 | rate-limit hit | | alert on 100 misses per hour per IP | |
| Customer accepts after expiry | refused with message | | | | owner extends `valid_until` |
| Currency not USD | rejected | | | | |
| Timezone | `valid_until` is end of that date in tenant timezone | | | | |

## 12. Security and privacy

Data classes: customer name, email, phone, IP, user agent, scope of work and price (PII and commercial data). Tokens are 32 random bytes, stored hashed, expire (default 30 days or `valid_until`), revocable, never logged. Retention: quotes and acceptances kept as financial records (OQ-3-07); views purged after 13 months. Deletion request path: contact fields on quotes and acceptances blanked, acceptance hash row retained.

## 13. Compliance

Home-improvement contract rules differ by state (written contract, right to cancel within three days for door-to-door sales under the FTC Cooling-Off rule [K], license numbers on documents). These are the client's responsibility; the portal provides a free-text terms block and a licence-number field on the client profile shown on quotes, and the doc lists them as counsel question OQ-3-05. E-sign: E-SIGN and UETA generally allow electronic acceptance [K], not legal advice; counsel review. Texting rules as SPEC-3-04 section 7.

## 14. Observability

Metrics: quotes sent, viewed, accepted per week; time from send to view; accept rate; failed sends. Alert on send failure rate over 20 percent in an hour. Screen: client Money, Quotes funnel tile; agency view per tenant is admin only.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-3-04-A1 | unit | `crm/tests/unit/money/quote-totals.test.ts` | line rounding, tax rounding, totals equal sum, quantity decimals |
| SPEC-3-04-A2 | integration | `crm/tests/integration/money/quotes.test.ts` | a public token opens only its own quote and returns no internal fields |
| SPEC-3-04-A3 | integration | same | accept stores name, ip, terms hash, total; second accept returns first |
| SPEC-3-04-A4 | integration | same | acceptance rows cannot be updated or deleted |
| SPEC-3-04-A5 | flow | `crm/tests/flow/quote-to-invoice.test.ts` | draft, send (stub), view, accept, convert creates invoice with same total |
| SPEC-3-04-A6 | integration | quotes.test.ts | send refused without consent or in quiet hours; nothing sent |
| SPEC-3-04-A7 | integration | quotes.test.ts | editing after send is refused; void and reissue works |
| SPEC-3-04-A8 | integration | `isolation.test.ts` | tenant A cannot read B quotes, lines, acceptances |
| SPEC-3-04-A9 | integration | quotes.test.ts | expiry job marks expired and public accept is refused |
| SPEC-3-04-A10 | guard | `crm/tests/guards/gate-only.test.ts` | send path calls the gate (grep rule) |
| SPEC-3-04-A11 | flow | `crm/tests/flow/billing-defaults.test.ts` | with no setting, an accepted quote auto-creates one draft invoice and sends nothing (decision 2026-12-23) |
| SPEC-3-04-A12 | flow | same | a tenant that sets `quotes.auto_convert` to false gets no invoice on accept |

## 16. Acceptance

1. Totals are exact integer arithmetic (A1). 2. A link opens one quote only (A2). 3. Acceptance is recorded once with evidence and cannot be altered (A3, A4). 4. Accepted quote converts to an invoice with the same total (A5). 5. Nothing sends without the gate (A6, A10). 6. Sent quotes are immutable (A7). 7. Isolation holds (A8). 8. Expired quotes cannot be accepted (A9).

## 17. Rollout and rollback

Order: migration 1164; module off; enable for tenant zero demo data; then one client. Later extension (not in this build, DN-08 residential first): commercial retainage lines and progress billing, added as `retainage_pct` on lines and a separate spec. Rollback: module off; tables additive; sent links keep working until revoked, so rollback revokes all open links first (script) and loses no accepted records.

## 18. Open questions

OQ-3-05 (counsel: acceptance wording, cooling-off notice, licence display), OQ-3-09 (does the first remodeler want optional line items and good-better-best options in v1), DN-19.
