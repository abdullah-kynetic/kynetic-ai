# Phase 6 open questions

Written by thread S6, 2026-12-16. None of these was answered by `DECISIONS-NEEDED.md`; this thread did not edit that file. "Default" is what the spec assumes if no answer comes. Items marked BLOCKING stop approval of the named spec.

| Id | Question | Specs | Default assumed | Blocking |
|---|---|---|---|---|
| Q-1 | PARTLY ANSWERED 2026-12-16 from resend.com docs: send API takes `headers`, `tags`, `Idempotency-Key` (24 h); batch up to 100 emails, no attachments; default rate limit 10 requests/second per team; webhook events include bounced (with `bounce.type` Permanent/Temporary), complained, delivery_delayed, suppressed, and `domain.created/updated/deleted`; `POST /domains` confirmed; plans: Free 3 domains and 100 emails/day, Pro 10 domains $20/mo, Scale 1,000 domains from $90/mo. STILL UNCONFIRMED [K]: domain verify/get/delete endpoint paths and the full domain status list, the full list of bounce type values, whether `List-Unsubscribe` custom headers are honored as-is (the page does not mention it), Resend's marketing-email acceptable-use policy, and whether the account's plan currently covers our need. Re-check these on the first smoke test. | 6-01, 6-02, 6-04 | confirmed facts as written; the rest [K] | BLOCKING for 6-01 only on domain verify/status names |
| Q-1b | Cost fit: two domains per tenant (system and marketing) plus Kynetic's own means the Pro plan (10 domains) covers about 4 clients; Scale ($90/mo and up) is needed beyond that. Acceptable, or share one domain with two subdomains per tenant (subdomains may count as separate domains on Resend; unconfirmed)? | 6-01 | plan upgrade when the 5th domain is needed | no |
| Q-1c | Resend's 10 requests/second limit is per team across all tenants. Ask Resend for an increase before many tenants broadcast at once? | 6-02 | one shared token bucket below 10/s | no |
| Q-2 | Subdomain naming per stream: `mail.<client>` (system) and `news.<client>` (marketing), or the client chooses? Can a client with no website domain use a Kynetic subdomain until they have one? | 6-01 | defaults `mail.` and `news.`; no Kynetic shared sending in v1 | no |
| Q-3 | Who adds the DNS records: the client, or Kynetic on the client's behalf (needs their registrar login, a secrets issue)? | 6-01 | Client or their web person adds; we show records and a plain-language email they can forward | no |
| Q-4 | Consent by purpose: `canContact` has one `email` consent per contact. Should a marketing unsubscribe stop only marketing (recommended, so appointment confirmations still arrive) which requires a `purpose` dimension on consent? | 6-04, 6-02 | marketing-only scope via suppression `scope` plus purpose-aware consent check | BLOCKING for 6-04 |
| Q-5 | What counts as marketing consent for a client's existing customers (past customers who gave an email with no marketing opt-in)? Counsel question (KI-002 list). | 6-02, 6-04 | broadcasts only to contacts with recorded email marketing consent | BLOCKING for 6-02 |
| Q-6 | Suppression retention after delete-on-request: keep a salted hash so a deleted contact is never re-emailed? | 6-04 | keep hash only | no |
| Q-7 | Confirm DN-05 "native broadcasts" means: our own broadcast engine sending through Resend's send API, not Resend's Audiences/Broadcasts product. | 6-02 | our own engine | BLOCKING for 6-02 |
| Q-8 | Warm-up schedule and per-tenant daily cap numbers (proposed 50, 150, 500, 1,500 per day by domain age; default cap 500). Check against Resend and mailbox-provider guidance. | 6-02 | proposed numbers | no |
| Q-9 | API/MCP creating or scheduling broadcasts: the 11-20 service-API decision says full access, but outbound by API stays off until Abdullah gives rules. Expose read-only only in v1? | 6-02, 6-03 | read-only in v1 | no |
| Q-10 | Does Kynetic itself send marketing email (newsletter, existing-client updates) through the same module? Cold email to prospects is not allowed (D-007). | 6-02 | yes for consenting contacts only, same gate | no |
| Q-11 | Auto-pause thresholds (hard bounce 2% warn / 4% pause; complaint 0.05% warn / 0.1% pause; 7-day window, minimum 200 sends). | 6-06 | proposed numbers | no |
| Q-12 | Platform-wide circuit breaker if the shared Resend account's overall complaint rate rises? | 6-06 | yes, admin alert only in v1 | no |
| Q-13 | Rename the flag to `EMAIL_MARKETING_ENABLED` covering broadcasts and sequences, instead of `EMAIL_BROADCASTS_ENABLED`? | 6-02, 6-03 | one flag, `EMAIL_MARKETING_ENABLED` | no |
| Q-14 | Real client-rendering previews (Litmus or similar, paid third party) vs our own width and dark-mode previews plus a manual check in Gmail, Apple Mail, Outlook. | 6-05 | own previews and a manual check | no |
| Q-15 | One secret for unsubscribe and link tokens, or two? | 6-04, 6-05 | two, rotated independently | no |
| Q-16 | Where uploaded email images live in R2 and their retention. | 6-05 | `t/{tenantId}/email/` prefix, kept with the template | no |
| Q-17 | Confirm no web push in v1 (iOS web push requires an installed home-screen app and iOS 16.4+ [K]). | 6-07 | no push | no |
| Q-18 | Offline cache holds customer names, addresses and message snippets on the phone for 24 h. Acceptable, or shorten or require an app lock? | 6-07 | 24 h, minimized, purge on sign-out | BLOCKING for 6-07 |
| Q-19 | PWA name, icon and colors: Kynetic brand for all, or tenant branding for client installs? | 6-07 | Kynetic brand v1 | no |
| Q-20 | Voice-to-note transcription provider (OpenRouter-accessible speech model or another) and cost per minute. Needed only for voice; typed notes and photos do not depend on it. | 6-08 | voice flag off until chosen | BLOCKING for voice only |
| Q-21 | Wording of the property-photo consent in client job terms. Counsel. | 6-08 | none until counsel replies | no |
| Q-22 | Retention for field photos and sign-offs (proposed: life of the job record plus 7 years). | 6-08 | proposed | no |
| Q-24 | Use Resend's own open/click tracking (needs a tracking subdomain per domain) instead of our redirect later? | 6-05 | our own redirect v1 | no |
| Q-23 | The Phase 4 gated send endpoint (S4) spec must support `channel: email`, a template id and a `stream` field. This is a dependency on another thread's spec, not a decision. | 6-03 | assumed | no |
