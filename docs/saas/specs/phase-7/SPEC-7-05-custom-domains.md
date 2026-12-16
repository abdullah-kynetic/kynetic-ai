# SPEC-7-05: Custom domains

```
Module: Custom domains                Spec id: SPEC-7-05
Phase: 7                              Status: draft (decisions recorded, see section 18)
PRD ids: F-xx (white-label domains, to map at approval)   Known issues touched: none yet
Depends on: SPEC-2-02 (public booking page), the Phase 2 host mapping and Caddy ask endpoint (T2-A)
Amends: PHASE-7-PRODUCTIZE.md "Custom domains (decided 2026-12-11, DN-10)"
Approved by / date: Abdullah, 2026-12-15 (PT) on OQ-7-01, 08, 10, 13 as written below; remaining blockers listed in section 18
```

Tags used: [code] read in the repo, [K] outside knowledge that must be re-checked at build time, [proposal] my recommendation.

## 1. Purpose and non-goals

Let a client's public pages (booking page, forms, review page, later sites) be served on the client's own hostname, for example `book.theirshop.com`, with an automatically issued and renewed certificate. A client adds a hostname, is told exactly which DNS records to create, the portal proves the client controls the name, and only then does Caddy get permission to issue a certificate.

Non-goals:
- Staff, admin, dashboard, sign-in, API and webhook paths never run on a custom hostname. Sessions and cookies exist only on the portal host (`APP_BASE_URL`).
- No wildcard certificates and no wildcard hostnames.
- No email-domain verification (that is DN-05 and Resend, separate).
- No domain purchase or registrar integration.
- No Cloudflare for SaaS (DN-10 option B). Decided 2026-12-15 (OQ-7-01): option A, Caddy on-demand TLS, with a separate client-host Caddy block that is reachable directly on 443.
- No self-serve for clients unless Abdullah says so (OQ-7-04). Default: staff adds a hostname for a client, the client creates the DNS records.

## 2. Information flow

New flow, not in `INFORMATION-FLOW-MAP.md` today. Row to add at build: **Flow K, custom host**. Rows that change: the public booking page row and the public form row (they gain "served on a verified host").

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1. Add hostname | staff action (or client, OQ-7-04) | `tenant_hosts` (status `pending_dns`) | none | module `custom_domains` on, `CUSTOM_DOMAINS_ENABLED` | `host.added` |
| 2. Client creates DNS records | client at their registrar | none | their DNS | none | none |
| 3. Verify DNS | job `hosts.verify` (worker) | `tenant_hosts` (`dns_verified`, `last_checked_at`) | public DNS resolver | none | `host.dns_verified` |
| 4. Caddy asks permission | Caddy to `GET /api/internal/hosts/allow` | none (read only) | Caddy | `CUSTOM_DOMAINS_ENABLED` | none |
| 5. Certificate issued | Caddy | none | ACME CA | none | none |
| 6. Cert probe | job `hosts.probe` | `tenant_hosts` (`active` or `cert_failed`) | TLS handshake to the hostname | none | `host.active` or `host.cert_failed` |
| 7. Serve page | Next.js public route, host to tenant lookup | read only | none | host is `active` | none |
| 8. Remove hostname | staff or client | `tenant_hosts` (`removed`) | none | none | `host.removed` |

No outbound send happens in this flow. Emails to the client about status are in-app notices only (section 7).

## 3. Data model

Phase 2 (T2-A) creates the base hostname mapping. This spec defines the whole table so the two cannot drift; T2-A builds the columns marked "P2", this spec adds the rest in a later migration. [proposal] If T2-A already shipped different names, the reviewer reconciles at the start of T7-A (OQ-7-02).

Table `tenant_hosts` (migration `1270_tenant_hosts.sql`, from the Phase 7 range 1270 to 1289 in `BUILD-EXECUTION.md` section 1b; if Phase 2 already created the base table, the Phase 7 columns go in `1271_tenant_hosts_phase7.sql`).

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| id | uuid | no | gen_random_uuid() | pk (P2) |
| tenant_id | uuid | no | | fk tenants, on delete restrict (P2) |
| hostname | text | no | | lowercase, punycode (IDN converted), no port, no trailing dot (P2) |
| status | text | no | `pending_dns` | check in (`pending_dns`,`dns_verified`,`cert_pending`,`active`,`cert_failed`,`dns_lost`,`removed`) |
| verify_token | text | no | random 32 bytes hex | shown to the client in a TXT record |
| purpose | text | no | `public_pages` | check in (`public_pages`); room for later values |
| is_canonical | boolean | no | false | the one hostname other hostnames redirect to; at most one per tenant |
| redirect_to_canonical | boolean | no | false | when true, this host answers 308 to the canonical host |
| verified_at | timestamptz | yes | | |
| activated_at | timestamptz | yes | | |
| last_checked_at | timestamptz | yes | | |
| last_error_code | text | yes | | one of the codes in section 11 |
| removed_at | timestamptz | yes | | |
| created_by | uuid | yes | | fk users (null for system) |
| created_at / updated_at | timestamptz | no | now() | |

Constraints and indexes:
- Partial unique index on `hostname` where `status <> 'removed'` (one live owner per hostname, globally). This is what makes "domain in use by another tenant" a database fact, not a check in code.
- Index on `(tenant_id, status)`.
- Partial unique index on `(tenant_id)` where `is_canonical and status <> 'removed'`.
- Check: `hostname` matches `^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$` and length at most 253.
- Check: `hostname` is not the portal host, not a Kynetic domain, not an IP literal (enforced again in code, section 5).
- A row with status `removed` is kept for audit; its hostname is free for reuse.

Backfill: none (new table, no existing rows). Kynetic's own audit booking page (Phase 2) gets a row for `tenant zero` created by hand at build.

Rollback: `drop table tenant_hosts` is safe only while no row is `active`; the down migration refuses if any row is `active` and says so. Dropping stops the ask endpoint answering yes, so Caddy stops issuing and serving those hosts.

## 4. Tenant isolation and RLS

- `tenant_hosts` has `tenant_id` and RLS enabled and forced, same pattern as the other tenant tables [code: `withTenant`, `tenancy/`].
- Policy `tenant_hosts_tenant_rw`: select, insert, update where `tenant_id = current_setting('app.tenant_id')::uuid`. No delete policy (rows are marked `removed`).
- The host-to-tenant lookup on a public request happens before any tenant is known. It uses a `security definer` function `resolve_host(p_hostname text)` that returns only `(tenant_id, status, is_canonical, canonical_hostname)` for one exact `active` hostname and nothing else. The app role may execute it; it cannot list hosts. [proposal]
- The ask endpoint uses a second `security definer` function `host_allowed(p_hostname text)` returning boolean for statuses `dns_verified`, `cert_pending`, `active`.
- The platform admin overview of all hosts reads through `withPlatform` [code: `tenancy/withPlatform.ts`], staff only.
- Isolation tests (file `tests/integration/isolation.test.ts`, extend): `SPEC-7-05-I1` client A cannot select, insert or update client B's host rows; `SPEC-7-05-I2` `resolve_host` for B's hostname returns B's tenant id only, never A's; `SPEC-7-05-I3` the app role cannot select `tenant_hosts` without a tenant context.

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Rate limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/api/internal/hosts/allow` | GET | Caddy only: shared secret in the `ask` URL query plus the request must come from the internal Docker network (checked by source address) | `domain` (query) | 200 empty body if allowed, 404 if not | 400 bad name, 401 bad secret | `hostAsk`: 60 per minute per source, plus an in-memory cache of the answer for 30 seconds | read only |
| Server action `addHost` | POST | staff, or client user with `settings.domains` (OQ-7-04) | `hostname` | host row with the DNS records to show | `HOST_INVALID`, `HOST_RESERVED`, `HOST_IN_USE`, `HOST_LIMIT` | `hostAdd`: 10 per hour per tenant | same hostname twice for the same tenant returns the existing row |
| Server action `recheckHost` | POST | same | `hostId` | updated row | `NOT_FOUND` | `hostRecheck`: 6 per hour per host | safe to repeat |
| Server action `setCanonical`, `setRedirect` | POST | same | `hostId`, flag | row | `HOST_NOT_ACTIVE` | none | safe to repeat |
| Server action `removeHost` | POST | same, typed hostname confirmation | `hostId` | row (`removed`) | `NOT_FOUND` | none | safe to repeat |
| `/api/admin/platform/hosts` | GET | staff admin | filters | all hosts with status | | `apiUser` | read only |

Rules for `hostname` input (`HOST_INVALID`, `HOST_RESERVED`):
- Lowercased, IDN to punycode, reject any port, path, scheme, IP, `localhost`, single-label names, and wildcard `*`.
- Reserved: the portal host, any host under `kyneticai.com`, and any suffix listed in an env allow-block list [proposal: `RESERVED_HOST_SUFFIXES`].
- Reject public suffixes themselves (for example `co.uk`) using the public suffix list [K, verify the library at build].
- `HOST_LIMIT`: at most 3 live hosts per tenant [proposal, OQ-7-05].

Scopes: none new. A host list tool is **not** exposed over MCP in v1 (OQ-7-06); platform admin screens only.

Host-based routing in `proxy.ts` [code: `src/proxy.ts`]: if the request `Host` is not the portal host, then (a) look up `resolve_host`; (b) unknown or non-active host returns 404 with no tenant hint; (c) active host serves only the public path allow-list (`/p/**`, `/book/**`, `/f/**`, `/r/**`, exact names fixed by the Phase 2 and 5 specs) and the static asset paths those pages need; every other path returns 404; (d) the origin check for posts on those pages accepts the request's own verified hostname, because today it compares only to `APP_BASE_URL` [code: `isOriginAllowed`]; (e) no auth cookies are read or set; (f) security headers still apply with a per-request nonce.

## 6. Events and jobs

Events (payload ids only, version 1, emitted in the same transaction as the row change): `host.added`, `host.dns_verified`, `host.active`, `host.cert_failed`, `host.dns_lost`, `host.removed`. Subscriber: `notifications` creates an in-app notice for the tenant's admins (idempotency key `host:<id>:<status>`; a duplicate is ignored).

Queues:
- `hosts.verify`: payload `{hostId}`. Runs 1 minute after add, then every 5 minutes for `pending_dns` and `cert_failed` hosts for up to 72 hours, then daily for 14 days, then the host is marked `dns_lost`-style "expired, remove or recheck" [proposal]. For `active` hosts it runs once a day to detect DNS that no longer points here. Retry: 3 with backoff 30 s. On exhaustion: `last_error_code = VERIFY_JOB_FAILED`, notice to staff.
- `hosts.probe`: payload `{hostId}`. After `dns_verified` it waits 60 seconds then opens a TLS connection to the hostname (SNI) on our public address, which triggers Caddy to issue on first handshake. Checks the certificate subject and validity, then sets `active`. Retries every 2 minutes up to 10 times, then `cert_failed`.
- Both jobs no-op if the host row is `removed` or the tenant is gone [PHASE-7 failure mode].

## 7. Outbound and consent

This module sends no text, call or email. It does make outbound network calls: DNS queries and one TLS handshake to the client's own hostname. These are not subject to `outbound/gate.ts` (the gate covers contacting people). They are covered by the SSRF rules in section 12. Status messages to the client are in-app notices only. If a later spec adds email on certificate failure it must go through the gate.

## 8. Flags and kill switches

| Flag | Where | Default | Effect | Who turns it on |
|---|---|---|---|---|
| `CUSTOM_DOMAINS_ENABLED` | env (`runtime.env`) | `false` | When false, the ask endpoint always answers 404 and `proxy.ts` treats every non-portal host as unknown | Abdullah, with the Caddy change (a named yes) |
| `custom_domains` | `tenant_modules` | off | Hides the Domains settings screen and blocks `addHost` for that tenant | staff admin, per tenant |
| `HOST_ASK_SECRET` | secret in `runtime.env` | none | Shared secret for the ask URL | Abdullah (secret handling is his) |

Kill switch: setting `CUSTOM_DOMAINS_ENABLED=false` and reloading stops new certificates immediately. Already issued certificates stay in Caddy storage but are not served because the app returns 404 for the host.

## 9. Provider contract

Providers here are infrastructure, behind two small adapters so tests run in stub mode:

- `DnsResolver` (`lookupTxt(name)`, `lookupCname(name)`, `lookupA(name)`, `lookupAaaa(name)`). Real: Node `dns.promises` with a fixed public resolver list (1.1.1.1, 8.8.8.8), timeout 3 s, 2 attempts. Stub: in-memory table set by tests. Error mapping: NXDOMAIN to `DNS_NOT_FOUND`, timeout to `DNS_TIMEOUT` (retry, not a failure), SERVFAIL to `DNS_ERROR`.
- `TlsProbe` (`handshake(hostname, ip)`). Real: `tls.connect` to our public address with SNI, 5 s timeout, reads the peer certificate. Stub: returns a canned certificate. Mapping: handshake error `TLS_HANDSHAKE_FAILED`, wrong subject `TLS_WRONG_CERT`, expired `TLS_EXPIRED`.
- No webhooks. Replay rule: not applicable because no inbound provider webhook exists. The Caddy ask call is a read and safe to repeat.

DNS records the client creates (shown with copy buttons):
1. Pointing record. Subdomain: `CNAME book.theirshop.com -> hosts.kyneticai.com` [proposal, name set by OQ-7-01]. Apex: `A` (and `AAAA` if we have one) to the public address, or an `ALIAS`/`ANAME` where the registrar offers it.
2. Ownership record: `TXT _kynetic-verify.book.theirshop.com = <verify_token>`.

A host verifies when the TXT value matches exactly and the pointing record resolves to our target (CNAME chain ends at our target, or A/AAAA equals our address set). If the client has a CAA record that does not allow our CA, the status is `cert_failed` with `CAA_BLOCKED` (checked by lookup before probing) [K, CAA is checked by CAs].

## 10. UI states

Screen A: **Settings > Domains** (client admin or staff, behind module `custom_domains`). Screen B: **Admin > Platform > Domains** (staff, section SPEC-7-08). Design tokens from `docs/DESIGN_SYSTEM.md`; Frappe CRM style direction applies (see DECISIONS); WCAG 2.2 AA; touch targets follow the open 32 versus 44 px question and are not decided here.

| State | Screen A copy and behavior |
|---|---|
| Loading | Skeleton rows, no copy |
| Empty | "Use your own web address for your booking page. Add a name like book.yourshop.com." Button "Add a domain" |
| Pending DNS | Badge "Waiting for DNS". Shows the two records with copy buttons, "We check every 5 minutes. DNS changes can take up to a few hours." Button "Check now" (rate limited, shows "Try again in N minutes") |
| DNS verified, certificate pending | Badge "Getting your security certificate". "This usually takes under 2 minutes." |
| Active | Badge "Live". Link to the page. Controls: make primary, redirect to primary, remove |
| Certificate failed | Badge "Needs attention" with the reason code mapped to plain words: "Your domain has a CAA record that blocks our certificate provider", "We could not reach your domain over HTTPS", "Certificate limit reached, we will retry tomorrow" |
| DNS lost | Badge "DNS changed". "Your records no longer point here. Your page is still reachable at <portal address> until you fix them." |
| Domain in use | Error on add: "This domain is already connected to another account. Contact us if it is yours." (does not name the other tenant) |
| Invalid or reserved | "Enter a name like book.yourshop.com. Names ending in kyneticai.com cannot be used." |
| Error | "Something went wrong. Nothing was changed." with a retry |
| Partial | Some hosts active, one failed: each row shows its own badge |
| No permission | Screen hidden; direct URL shows 403 page |
| Module off | Screen hidden; direct URL shows "Not part of your plan" [wording by Abdullah later] |
| Flag off (`CUSTOM_DOMAINS_ENABLED=false`) | Screen shows "Custom domains are not available yet." and Add is disabled |
| Phone width | Single column, records in stacked cards, copy buttons full width |

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alerted | Manual repair |
|---|---|---|---|---|---|
| DNS not yet pointing | "Waiting for DNS" | `host.verify` with code `DNS_NOT_FOUND`, hostname, no secrets | every 5 min for 72 h | none | client fixes records |
| TXT mismatch | "Ownership record is wrong" | `TXT_MISMATCH` | same | none | client fixes record |
| DNS resolver timeout | unchanged status, "Checking" | `DNS_TIMEOUT` | normal schedule | monitor if more than 20 in 15 min | none |
| Certificate issue fails (ACME error, rate limit) | "Needs attention" | `TLS_HANDSHAKE_FAILED` plus ACME code if available from Caddy log | probe 10 times, then stop | staff in-app notice | read Caddy log, retry with `recheckHost` |
| Let's Encrypt rate limit hit | "Certificate limit reached, we will retry" | `ACME_RATE_LIMITED` | next day | staff notice | wait; see OQ-7-07 for the fallback issuer |
| CAA blocks us | "Needs attention" | `CAA_BLOCKED` | none until client changes | none | client edits CAA |
| Hostname used by another tenant | add refused | `HOST_IN_USE` (count only) | none | none | staff reviews who owns it |
| Duplicate add (double click) | one row | none | none | none | none |
| Worker crash mid-verify | row stays in its last status; job retried | pg-boss failure | 3 | exhausted job notice [code: `noteExhaustedJob`] | none |
| Tenant over cap or suspended | public page returns the "temporarily unavailable" page; host stays mapped | `tenant_suspended` | none | none | resume tenant |
| Tenant deleted or offboarded | host marked `removed` by the offboarding action; jobs no-op | `host.removed` | none | none | none |
| Caddy ask endpoint down | new certificates cannot be issued; existing hosts keep serving | Caddy log | Caddy retries | uptime monitor on `/api/health` | restart app |
| Client moves domain to another tenant | old row `removed` first, then add on the new tenant succeeds | audit rows | none | none | staff does the removal |
| Clock or timezone | all timestamps stored UTC; certificate expiry compared in UTC | none | none | none | none |
| Bad input | field error | none | none | none | none |

## 12. Security and privacy

- Data classes stored: hostnames and verification tokens (business data, not PII). No personal data. Retention: `removed` rows kept 13 months for audit, then purged with the tenant's other audit rows [follows the 12-15 retention decision].
- Secrets: `HOST_ASK_SECRET` in `runtime.env` only, never in git or logs. It is not in `tenant_secrets` because it is platform level.
- **Certificate abuse.** An attacker who can point any domain at our server could ask Caddy for certificates. The ask endpoint is the only barrier: it answers yes only for hostnames in the table in a verified state. It never answers yes for unknown names, IP literals, or the portal host.
- **Host header attacks.** Unknown hosts return 404 with no body detail. The portal never builds absolute links from the request `Host`; it uses the stored hostname for the tenant.
- **Subdomain takeover.** When a host is removed, the row is marked `removed`, the app stops answering for it, and the UI tells the client to delete their DNS record.
- **Cookie scope.** No cookies on custom hosts, so a malicious tenant page cannot reach staff sessions. Public pages must not embed staff data.
- **SSRF.** The DNS and TLS probes only connect to the address we resolved and only on port 443. Probes refuse private, loopback and link-local addresses (IPv4 and IPv6). A hostname that resolves to a private address cannot become `dns_verified`.
- Logs never contain the verify token or the ask secret.

## 13. Compliance

- Public pages on a client domain still carry the consent text, privacy and terms links the page specs require. The links point to the portal's legal pages with the tenant's business name. Counsel review of that wording is already open (KI-002, DN-09).
- No TCPA or CAN-SPAM rule applies to this module itself.
- Let's Encrypt subscriber agreement and rate limits apply to the Kynetic account [K, check current terms and limits at build; I did not look them up while writing this spec].
- Anything needing counsel: none new.

## 14. Observability

Metrics: hosts by status, time from add to active (p50, p95), ask calls per minute and answers, cert failures per day, DNS lost count. Log events: `host.added`, `host.verify`, `host.probe`, `host.ask` (hostname and answer only). Alert rules to add in `monitoring/rules.ts` [code]: `host_cert_failed` (any host in `cert_failed` for more than 24 h), `ask_flood` (more than 300 ask calls with answer no in 10 minutes). Admin screen: SPEC-7-08 Domains tab.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-7-05-A1 | integration | `tests/integration/hosts-routing.test.ts` | A verified hostname serves only its own tenant's public page; the same path on another tenant's hostname shows that tenant's data only |
| SPEC-7-05-A2 | integration | same | Unknown host, `pending_dns` host, `removed` host each return 404 with an identical body |
| SPEC-7-05-A3 | integration | `tests/integration/hosts-ask.test.ts` | Ask endpoint returns 200 only for `dns_verified`, `cert_pending`, `active`; 404 for everything else, including the portal host and IP literals |
| SPEC-7-05-A4 | integration | same | Ask without the secret returns 401; with the secret from outside the internal network returns 401 |
| SPEC-7-05-A5 | integration | same | Rate limit: the 61st ask in a minute returns 429 |
| SPEC-7-05-A6 | integration | `tests/integration/hosts-model.test.ts` | A second live row with the same hostname is refused by the database; after `removed` the name can be added again |
| SPEC-7-05-A7 | unit | `tests/unit/hosts-validate.test.ts` | Invalid, reserved, IP, port, wildcard, public suffix and single-label names are refused with the right code; IDN is converted |
| SPEC-7-05-A8 | integration | `tests/integration/hosts-verify.test.ts` | With stub DNS, matching TXT plus correct CNAME moves to `dns_verified`; wrong TXT does not; private address answer does not |
| SPEC-7-05-A9 | integration | same | Verify job twice produces one `host.dns_verified` event and one notice |
| SPEC-7-05-A10 | integration | same | Removing a host stops the ask answer and the page within one request; running jobs no-op |
| SPEC-7-05-A11 | integration | `tests/integration/hosts-routing.test.ts` | On a custom host, `/admin`, `/dashboard`, `/api/**`, `/sign-in` return 404 and no `Set-Cookie` is sent |
| SPEC-7-05-A12 | integration | same | A POST from the host's own origin to a public form is accepted; from another origin is refused |
| SPEC-7-05-A13 | integration | same | `redirect_to_canonical` answers 308 to the canonical host with the same path |
| SPEC-7-05-A14 | integration | `tests/integration/hosts-flags.test.ts` | `CUSTOM_DOMAINS_ENABLED=false` makes ask answer 404 and routing treat the host as unknown |
| SPEC-7-05-A15 | integration | `tests/integration/hosts-limits.test.ts` | 4th live host for a tenant is refused (`HOST_LIMIT`) |
| SPEC-7-05-I1 to I3 | isolation | `tests/integration/isolation.test.ts` | Section 4 |
| SPEC-7-05-M1 | manual, named approval | none | One real certificate issued for one Kynetic-owned test hostname on staging (not prod) |

## 16. Acceptance

1. A custom hostname serves only its own tenant and answers 404 for every other tenant's data (A1, A2, I2).
2. Caddy is told yes only for hostnames a tenant added and proved (A3, A8).
3. Strangers cannot trigger certificate issuance by pointing a name at the server (A3, A4, A5, A14).
4. A hostname belongs to exactly one live tenant (A6).
5. Removing a domain stops serving it (A10).
6. No staff, admin, auth, API or cookie surface exists on a custom host (A11).
7. Posting a form from a custom host works and cross-origin posting does not (A12).
8. Redirects from secondary hostnames to the canonical one work (A13).
9. The UI shows each of the states in section 10 (manual check on desktop and phone width, recorded in the PR).
10. Repeating any job or action creates no duplicate rows, events or notices (A9).
11. The flag off means no issuance and no serving (A14).
12. One real certificate on staging, once, under a named approval (M1).

## 17. Rollout and rollback

Order: (1) migration; (2) deploy app with `CUSTOM_DOMAINS_ENABLED=false`; (3) Abdullah approves the Caddy change (see OQ-7-01: the current edge is Cloudflare in front with port 443 limited to Cloudflare ranges [code: `deploy/prod/Caddyfile`, `deploy/prod/README.md`], which does not allow direct custom-domain traffic); (4) on staging first: add the `on_demand_tls { ask ... }` global block and a catch-all `https://` site block; (5) manual test M1 with a Kynetic-owned hostname; (6) enable flag on production, then `custom_domains` for one tenant (Kynetic itself); (7) first client domain.

Runbook: `docs/runbooks/deploy.md`; a new `docs/runbooks/custom-domains.md` is written by the build thread (not by this spec thread).

Rollback: set the flag false; remove the Caddy block (Abdullah); keep the table. Loses: nothing except that custom-domain pages stop serving; clients fall back to the Kynetic address. Certificates already in Caddy storage can stay.

**EXECUTION-TIME GATE (decided 2026-12-15, OQ-7-01).** Abdullah approved option A as a spec item only: a separate Caddy site block (or second public address) for client hostnames, with port 443 reachable from the internet for that block only, and the main portal host staying behind Cloudflare with 443 limited to Cloudflare ranges. Applying any part of it in production (Caddy config, firewall rule, DNS record such as `hosts.kyneticai.com`) needs his separate named yes at execution time, stating the exact change. Staging first. The build thread stops at that step. This spec and the build up to that step make none of these changes.

## 18. Open questions

All in `OPEN-QUESTIONS.md`. Answered: OQ-7-01 (option A, execution-time gate above). Still open and blocking the build start, not the design: OQ-7-02 (reconcile with the Phase 2 table names, coordinator with S2) and OQ-7-03 (hostname target and public address, a DNS change that needs his yes at execution). Not blocking: OQ-7-04, OQ-7-05, OQ-7-06, OQ-7-07.
