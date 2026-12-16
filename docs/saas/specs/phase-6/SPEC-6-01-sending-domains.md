# SPEC-6-01 Sending domains

```
Module: Sending domains           Spec id: SPEC-6-01
Phase: 6                          Status: draft
PRD ids: F-30, F-35               Known issues touched: none new
Depends on: none (Phase 5 exit for entry)   Amends: PHASE-6-EMAIL-SOCIAL-PWA.md "Email platform"
Approved by / date:
```

Code facts used: Resend adapter `crm/src/server/adapters/email/resend.ts` (send, parseWebhook only), single env sender `EMAIL_FROM_ADDRESS` in `env.ts`, `sendEmailToContact` in `messaging/email.ts` passes `deps.fromAddress ?? env.EMAIL_FROM_ADDRESS`. No per-tenant domain exists today [code]. Resend facts below were checked against resend.com docs on 2026-12-16 (sources in INDEX.md); anything still marked [K] was not confirmable from the docs pages read and must be checked before build (OPEN-QUESTIONS Q-1).

## 1. Purpose and non-goals
Let each tenant verify its own sending domain with Resend so mail comes from the client's own name, in two separate streams (system and marketing) on separate subdomains, and block any send from an unverified domain.

Non-goals: sending through a client's Gmail or Outlook (decided no, DN-05); a second email provider; inbound email or reply parsing; custom tracking domains (Phase 7, SPEC-7-05); managing the client's DNS for them (we show records, they add them).

## 2. Information flow
Adds flow map section "Email" (new rows E-1..E-4, to be copied into `INFORMATION-FLOW-MAP.md` by the T6-A thread; this spec does not edit the map).
| Step | Writer | Table | Provider | Gate/flag | Event |
|---|---|---|---|---|---|
| E-1 Client owner enters a domain and picks stream subdomains | server action `createSendingDomain` | `email_sending_domains` | Resend `POST /domains` (confirmed; takes `name`, `region`, return-path subdomain default `send`) | module `email_marketing` or `platform`; `EMAIL_DOMAINS_ENABLED` | `email.domain_created` |
| E-2 Portal shows DNS records, polls verification | job `email.domain.verify` | same | Resend verify/get domain [K] | PROVIDER_MODE | `email.domain_status_changed` |
| E-3 First send from a verified sender | `sendEmailToContact` / broadcast sender | `email_senders` read | Resend send | outbound gate + domain status `verified` | none new |
| E-4 Domain fails later (DNS removed) | job re-check | `email_sending_domains.status` | Resend get domain | monitor alert | `email.domain_status_changed` |
Rows changed: A6 (notifications email) keeps `EMAIL_FROM_ADDRESS` for Kynetic's own system stream only.

## 3. Data model
Migration `1100_email_sending_domains.sql` (provisional number; the second thread to merge renumbers, PROTOCOL).
`email_sending_domains`
| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | PK |
| tenant_id | uuid | no | | FK tenants, index |
| stream | text | no | | check in ('system','marketing') |
| domain | text | no | | lowercase fqdn, check `domain = lower(domain)`; e.g. `mail.acmeroofing.com` |
| resend_domain_id | text | yes | | set after create |
| status | text | no | 'pending' | check in ('pending','verifying','verified','failed','suspended') |
| records | jsonb | no | '[]' | array of `{type,name,value,priority?,status}` copied from Resend; no secrets |
| dmarc_policy | text | yes | | observed value from last check: none, quarantine, reject |
| last_checked_at / verified_at | timestamptz | yes | | |
| last_error | text | yes | | provider error code only |
| created_at / updated_at | timestamptz | no | now() | |
Constraints: unique (tenant_id, stream) while status not suspended (partial unique index); unique (domain) globally (one tenant owns a domain); a marketing and system row for one tenant must not share the same domain (check at insert in service plus unique (domain)).
`email_senders`
| Column | Type | Null | Notes |
|---|---|---|---|
| id | uuid | no | PK |
| tenant_id | uuid | no | FK, index |
| stream | text | no | 'system' or 'marketing' |
| domain_id | uuid | no | FK email_sending_domains |
| from_name | text | no | default tenant name |
| local_part | text | no | e.g. `hello`; check `^[a-z0-9._-]{1,64}$` |
| reply_to | text | yes | validated address |
| is_default | boolean | no | one default per (tenant, stream) |
| business_address | text | yes | physical address for marketing footer, required for marketing (SPEC-6-04) |
Backfill: none. Existing sends keep using env sender until a tenant has a verified system domain. Rollback: `drop table email_senders, email_sending_domains` (loses configured domains only; Resend-side domains are left and listed in the runbook for manual removal).

## 4. Tenant isolation and RLS
Both tables: `tenant_id` forced RLS, policy `tenant_id = current_tenant_id()` for app role select/insert/update; worker role (`system`) same policy; no delete for app role (status `suspended` instead). Platform admin read via existing admin context. Tests in `crm/tests/integration/isolation.test.ts`: `SPEC-6-01-A5` (client A cannot read or write client B's domain or sender), and domain uniqueness across tenants returns a validation error without leaking the owner.

## 5. API surface
Server actions (staff and client owner only, per module permissions):
| Name | Input | Output | Errors | Notes |
|---|---|---|---|---|
| `createSendingDomain` | stream, domain (fqdn, not a free-mail domain list: gmail, outlook, yahoo, icloud, etc.) | domain row with records | VALIDATION_FAILED, CONFLICT (taken), MODULE_OFF, PROVIDER_UNAVAILABLE | idempotency: same tenant+stream+domain returns existing |
| `refreshSendingDomain` | id | row | RATE_LIMITED (1 per 30 s per domain) | enqueues verify job |
| `removeSendingDomain` | id | ok | IN_USE (a broadcast is scheduled) | sets suspended, calls Resend delete (path [K]) |
| `saveSender` | stream, local_part, from_name, reply_to, business_address | row | VALIDATION_FAILED, DOMAIN_NOT_VERIFIED | |
Service scopes (provisional): `email:domains:read`, `email:domains:write` in `service-auth/scopes.ts`. MCP tools: `list_sending_domains`, `get_sending_domain` read-only in v1.

## 6. Events and jobs
Events: `email.domain_created`, `email.domain_status_changed` (payload: domainId, tenantId, from, to), emitted in the same transaction as the row change. Queue `email.domain.verify` (payload: domainId only), retry back-off per `jobs/queues.ts`; polling schedule 1 min for 10 min, then 10 min for 48 h, then mark `failed` and notify the tenant owner. Re-check job `email.domain.recheck` daily for verified rows. Duplicate job runs are harmless (idempotent status write).

## 7. Outbound and consent
This module sends nothing itself. It adds a pre-check inside the existing send path: a send for stream S is refused with block reason `email_domain_not_verified` when no verified domain exists for (tenant, S), before the provider adapter is reached. The check lives next to `isEmailSuppressed` in `messaging/email.ts` and in the broadcast sender (SPEC-6-02). Consent basis is unchanged and still checked by `checkOutbound`.

## 8. Flags and kill switches
`EMAIL_DOMAINS_ENABLED` (env, default false); per-tenant module `email_marketing` (new key in `modules/keys.ts`, default off) for the marketing stream; system stream domain needs only `platform`. Turned on by staff after a test domain passes. `OUTBOUND_ENABLED=false` still blocks every send even with a verified domain.

## 9. Provider contract
Resend plan limit (confirmed 2026-12-16): Free 3 domains, Pro 10 domains, Scale 1,000 domains. Decision 2026-12-16: spec against the Free tier; nothing is purchased. Two streams per tenant means two domains per tenant, so the Free tier's 3 domains cover Kynetic's own system domain plus one test client's two streams (or Kynetic's two plus one). `createSendingDomain` therefore checks `EMAIL_PLATFORM_DOMAIN_LIMIT` (default 3) against the count of non-suspended rows and refuses with `PLAN_LIMIT` (message "The email plan has no room for another domain. Kynetic has been told.") and raises the `email.upgrade_recommended` alert (SPEC-6-02 upgrade trigger). Pro (10 domains) and Scale (1,000) are Abdullah's choice later. Resend also recommends sending from subdomains and separate subdomains for marketing and transactional [confirmed].

Extend `EmailProvider` interface (`adapters/email/types.ts`) with `createDomain(domain) -> {id, records[]}`, `getDomain(id) -> {status, records[]}`, `verifyDomain(id)`, `deleteDomain(id)` (create is confirmed; the exact verify/get/delete paths and the full status value list were not on the pages read and stay [K]); stub (`fake.ts`) returns deterministic records and flips to verified after N polls. Real: timeout 10 s; 401/403 -> `config`; 429 and 5xx -> `transient`; 409/422 -> `permanent` mapped to `DOMAIN_TAKEN` or `INVALID_DOMAIN`. Domain-level webhook events (`domain.created`, `domain.updated`, `domain.deleted`, confirmed) accepted through the existing signed Resend webhook; unknown types stay `ignored_event`. Replay rule: provider status wins, writes are last-write-by-checked-time.

## 10. UI states
Screen: Settings > Email sending (client) and a read view on admin client page.
| State | Copy |
|---|---|
| Loading | "Checking your email domains..." skeleton rows |
| Empty | "No sending domain yet. Add one so email comes from your business name." Primary button "Add domain" |
| Pending | Records table (Type, Name, Value) each with a Copy button, status chip "Waiting for DNS"; "DNS changes can take up to 48 hours." |
| Verified | Green chip "Verified on {date}"; sender editor |
| Failed | "We could not verify {domain}. Check that all records match, then try again." with per-record mismatch |
| Error | "Could not reach the email service. Your settings are safe. Try again." |
| No permission | "Only the account owner can change email domains." |
| Module off | "Email marketing is not on for your account. Ask Kynetic to turn it on." (system domain row still shown) |
| Flag off | Same as module off plus staff-only hint |
| Phone width | records become stacked cards; Copy button 44 px |
Tokens per `docs/DESIGN_SYSTEM.md`; WCAG 2.2 AA: copy buttons labelled "Copy value for {record name}", status not by color alone.

## 11. Failure modes
| Fails | User sees | Logged | Retries | Alert | Repair |
|---|---|---|---|---|---|
| Resend down at create | error banner, nothing saved | provider_error | user retry | none | retry |
| Duplicate webhook | nothing | dedupe by svix-id (existing `ingestWebhook`) | n/a | none | n/a |
| Worker crash mid-verify | status stays verifying | job failed | pg-boss | monitor if stuck > 1 h | requeue from admin |
| Tenant suspended | domain shows paused | gate deny | n/a | none | unsuspend |
| Tenant over cap | n/a (no sending here) | | | | |
| Bad input (free-mail domain, IP, typo) | field error | | | | edit |
| Clock/timezone | polling uses UTC; copy shows tenant timezone | | | | |
| DNS removed after verified | banner "Sending paused: DNS records missing"; marketing sends blocked | status change | daily recheck | admin alert | re-add records |

## 12. Security and privacy
Data: domain names and DNS records (non-secret), business address (business data). Resend API key stays platform-level in env `RESEND_API_KEY` (never per-tenant in v1; revisit with Composio). Never log API key or full webhook bodies. Retention: rows kept for the life of the tenant; deleted with tenant offboarding (soft status first). Deletion path: `removeSendingDomain`.

## 13. Compliance
CAN-SPAM requires accurate From and a physical address [K, counsel to confirm wording]; domain authentication (SPF, DKIM, DMARC) is required by large mailbox providers for bulk senders [K]. Enforcement: marketing sender cannot be saved without `business_address`; marketing send refused without verified domain.

## 14. Observability
Log events `email.domain.*`; metric: domains by status per tenant; alert rule via `monitor.check`: any verified domain not rechecked in 48 h, any domain `failed`. Admin screen: client detail > Email. Runs viewer shows each verify run (run recorder O-1 when present).

## 15 and 16. Acceptance and test plan
| Id | Acceptance (observable) | Test id / level / file |
|---|---|---|
| SPEC-6-01-A1 | Creating a domain in stub mode stores records and status `pending`; after the fake verifies, status is `verified` and an event is emitted | integration, `crm/tests/integration/email-domains.test.ts` |
| SPEC-6-01-A2 | A marketing send for a tenant with no verified marketing domain returns blocked `email_domain_not_verified` and calls no provider | integration, same file |
| SPEC-6-01-A3 | The same domain cannot be added by two tenants; the second gets CONFLICT with no owner info | integration |
| SPEC-6-01-A4 | A free-mail domain (gmail.com) is refused | unit, `email-domain-validation.test.ts` |
| SPEC-6-01-A5 | Client A cannot read or write client B's domains or senders | isolation, `isolation.test.ts` |
| SPEC-6-01-A6 | A verified domain whose recheck finds missing records becomes `failed` and marketing sends are blocked | flow, `crm/tests/flow/email-domain-recheck.test.ts` |
| SPEC-6-01-A7 | A marketing sender cannot be saved without a business address | unit |
| SPEC-6-01-A9 | A 4th domain is refused with PLAN_LIMIT when the limit is 3, and an upgrade alert is raised | integration |
| SPEC-6-01-A8 | The domains page renders every state in section 10 with no axe violations at 1280 and 390 px | e2e, `crm/tests/e2e/email-domains.spec.ts` |

## 17. Rollout and rollback
Order: migration 1240 -> deploy with `EMAIL_DOMAINS_ENABLED=false` -> staff flip flag on staging copy -> real-provider smoke test with one Kynetic-owned test domain under a named approval (definition of done item 11). Runbook `docs/runbooks/deploy.md`. Rollback: flag off; revert deploy; drop tables only if no domain was created (otherwise leave tables, they are inert). Data lost on table drop: configured domains and senders.

## 18. Open questions
Q-1 (Resend facts and plan limits), Q-2 (subdomain naming `mail.` and `news.` vs client choice), Q-3 (who adds DNS: client or Kynetic) in OPEN-QUESTIONS.md.
