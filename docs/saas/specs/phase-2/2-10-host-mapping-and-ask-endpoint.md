# SPEC-2-10: Hostname to tenant mapping and Caddy ask endpoint

```
Module: Host mapping and ask endpoint   Spec id: SPEC-2-10
Phase: 2 (design and table), 7 (DNS verification UI)   Status: draft
PRD ids: custom domains (DN-10)         Known issues touched: none
Depends on: none                        Amends: PHASE-7-PRODUCTIZE "Custom domains", SPEC-7-05
Approved by / date: (not approved)
```

## 1. Purpose and non-goals
Decided 2026-12-11 and confirmed 2026-12-15 (DN-10): client-facing pages are served on each client's own domain with automatic certificates from Caddy on-demand TLS. Phase 2 builds the part every later page depends on: the `tenant_hosts` table, the resolver that turns a request hostname into a tenant, and the **ask endpoint** Caddy calls before it requests a certificate. Phase 7 adds the DNS verification screen and polish (SPEC-7-05). Until then pages run on a Kynetic address and the plan promises no custom domains.

Non-goals in Phase 2: no self-serve domain screen, no apex-domain redirect handling, no wildcard certificates, no email-domain verification (DN-05 is separate), no Caddy or DNS change (these are live changes and need a named yes), no certificate monitoring UI.

## 2. Information flow
New flow row **H1** "Hostname resolves to one tenant". Rows D4 and E-side pages depend on it.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| Staff or Kynetic adds a hostname | server action (Phase 2: platform admin or Kynetic staff only) | `tenant_hosts` | none | module `custom_domains` (SPEC-7-05 name), `CUSTOM_DOMAINS_ENABLED` | `host.added` |
| Verify (Phase 2: by hand) | Kynetic staff action "mark DNS verified" after checking the records; the automated `hosts.verify` job and probe are SPEC-7-05 (Phase 7) | `tenant_hosts` | none in Phase 2 | same | `host.dns_verified` |
| Caddy asks | `GET /api/internal/hosts/allow?domain=` | reads `tenant_hosts` | none | internal secret, flag | none |
| Request arrives | Next middleware | reads `tenant_hosts` (cached) | none | none | none |

## 3. Data model
Migration 1143 `tenant_hosts`.
**tenant_hosts** (names and columns match `docs/saas/specs/phase-7/SPEC-7-05-custom-domains.md` section 3, which defines the whole table; Phase 2 builds only the columns SPEC-7-05 marks P2, and Phase 7 adds `redirect_to_canonical`, `activated_at` and the rest in a later migration, so the two cannot drift): `id uuid pk default gen_random_uuid()`, `tenant_id uuid not null` fk `tenants` on delete restrict, `hostname text not null` (lowercase, punycode, no port, no trailing dot; grammar check from SPEC-7-05, length at most 253), `status text not null default 'pending_dns' check in ('pending_dns','dns_verified','cert_pending','active','cert_failed','dns_lost','removed')`, `verify_token text not null` (32 random bytes hex, shown to the client as a TXT value at `_kynetic-verify.<hostname>`), `purpose text not null default 'public_pages' check in ('public_pages')`, `is_canonical boolean not null default false` (at most one per tenant, partial unique index), `verified_at`, `last_checked_at`, `last_error_code text null`, `removed_at`, `created_by uuid null`, `created_at`, `updated_at`.
Constraints (same as SPEC-7-05): **partial unique index on `hostname` where `status <> 'removed'`** (a hostname maps to exactly one tenant, globally; a second tenant adding the same name is told only "domain in use by another account"); index `(tenant_id, status)`; check that the hostname is not the portal host, a Kynetic domain, or an IP literal. Reserved names (`portal.kyneticai.com`, `www.kyneticai.com`, and every host in `crm/deploy/Caddyfile`) are enforced in code from a `RESERVED_HOSTS` constant that a test compares with the Caddyfile (read only). A `removed` row is kept for audit and frees the hostname.
Reserved: `portal.kyneticai.com`, `www.kyneticai.com`, `mcp.*`, `n8n.*`, and any host already in Caddy config, listed in a `RESERVED_HOSTS` constant tested against the Caddyfile (Caddyfile read only).
Rollback: drop table. Backfill: none (tenant-zero's own host row is added by a named action in SPEC-2-11).

## 4. Tenant isolation and RLS
`tenant_hosts` has the standard tenant policy for staff reads and writes. The resolver and the ask endpoint do **not** run as a tenant; they call `SECURITY DEFINER` functions `resolve_host(p_hostname)` (returns tenant id, status, is_canonical, canonical hostname, only for an exact `active` hostname) and `host_allowed(p_hostname)` (boolean, true for `dns_verified`, `cert_pending`, `active`), each checking `app_role() = 'public_booking'` or `'system'`, with `search_path` pinned, taking no tenant input. Tests SPEC-2-10-I1 (tenant B cannot read A's hosts), I2 (`resolve_host` returns no row for `pending_dns`, `cert_failed`, `dns_lost`, `removed`), I3 (role without the right cannot call the functions).

## 5. API surface
| Route | Method | Auth | Input | Output | Errors | Limit |
|---|---|---|---|---|---|---|
| `/api/internal/hosts/allow` | GET | shared secret in shared secret in the `ask` URL query compared in constant time (`HOST_ASK_SECRET`, a secret set by Abdullah, not by this thread), plus accepted only from the Docker network address range | query `domain` | **200 empty body** if allowed, **404** otherwise | 400 missing or malformed domain, 401 bad secret | 600 per minute total; Caddy also rate-limits certificate issuance |
| Resolution | internal function used by middleware | none | request `Host` header | tenant context for public routes | unknown host → 404 page identical to any missing page | cached 60 s in memory, negative result cached 10 s |
| Add or remove host | server action | Kynetic staff (platform role), Phase 7 opens it to owners | hostname | row | 409 `in_use`, 422 invalid, reserved | 10 per hour |
| Verify | job and server action "Check now" | same | host id | status | | 6 checks per hour per host |

Caddy side (design only, not applied here): global option `on_demand_tls { ask http://app:3000/api/internal/hosts/allow }` [K: Caddy requires an `ask` endpoint or a rate-limit config for on-demand TLS; verify against the Caddy version on the VPS]; a catch-all site block `https:// { tls { on_demand } reverse_proxy app:3000 }` placed after the existing named blocks so existing hosts keep their certificates. The Caddyfile edit is a live change: exact diff will be shown and needs a named yes (OQ-15).

## 6. Events and jobs
Emits `host.added`, `host.dns_verified`, `host.removed` (ids only, version 1, same transaction); SPEC-7-05 adds `host.active`, `host.cert_failed`, `host.dns_lost`. **Phase 2 has no verification job**: DNS proof is a manual staff check against the TXT record, and only tenant zero's own host is expected to be added in Phase 2 (SPEC-2-11). The `hosts.verify` and `hosts.probe` jobs, the DNS resolver adapter, retries, and the client-facing screen belong to SPEC-7-05. Removal sets `removed`; the ask endpoint then answers 404 (cache bypassed on removal) and Caddy stops renewing; middleware 404s the host at once.

## 7. Outbound and consent
Not applicable because the module sends no customer message. Outbound DNS lookups only, through an adapter with timeouts (section 9).

## 8. Flags and kill switches
`CUSTOM_DOMAINS_ENABLED` (env, default false): when false the ask endpoint returns 404 for everything, so Caddy issues no certificate for any custom host. Kill switch tested (A7). Module `custom_domains` per tenant for adding hosts. Turned on only by Abdullah after the Caddy yes.

## 9. Provider contract
Not applicable in Phase 2 because no DNS lookup, TLS probe or provider call is built here (manual staff verification). The `DnsResolver` adapter (`lookupTxt`, `lookupCname`, `lookupA`, `lookupAaaa`) and the TLS probe are defined in SPEC-7-05 section 9. Let's Encrypt limits [K: certificates per registered domain, failed validations per hostname per hour] bound issuance; the ask endpoint is the first line of defense and `tenant_hosts` is the allow-list.

## 10. UI states
Phase 2 has a minimal Kynetic-staff screen (Admin → Tenant → Domains); the client-facing screen is Phase 7.

| State | Copy |
|---|---|
| Loading | skeleton |
| Empty | "No custom domain. Pages use {kynetic address}." |
| Error | "Could not check this domain." |
| Pending | "Waiting for DNS. Add this record: {type} {name} → {value}, and this TXT: {name} → {token}." |
| Verified | "DNS verified. The certificate is issued the first time someone visits." |
| Failed | "We could not verify after 72 hours. {last error}." with "Try again" |
| In use | "This domain is already used by another account." |
| No permission | staff only |
| Module or flag off | "Custom domains are not turned on." |
| Phone width | stacked |

## 11. Failure modes
| What fails | User sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Ask endpoint down | new certificates not issued; existing ones keep renewing from storage | `ask.error` | Caddy retries | monitor on endpoint health | restart app |
| Hostile hostnames (random SNI) | nothing | `ask.denied` counted | none | alert above 100 per minute | block upstream (Cloudflare) |
| DNS not pointing yet | "waiting for DNS" | `host.pending` | job | none | client fixes DNS |
| Domain moved to another tenant | old tenant host `removed` first, then new verified | audit | none | none | staff |
| Let's Encrypt limit hit | cert pending or failed | `cert.limit` | later | notification | wait, use another host |
| Tenant suspended | resolver 404s the host (status check joins tenant status) | none | none | none | resume |
| Worker crash | verify resumes | job log | sweep | monitor | none |
| Clock skew | token compare unaffected | none | n/a | none | n/a |

## 12. Security and privacy
Data: hostnames and verify tokens (low). The ask secret is an environment secret, never in git or logs. The endpoint never reflects input. Host header trust: only Caddy (private network) reaches the app, and the app resolves `Host` against `tenant_hosts`, never `X-Forwarded-Host` from outside. Open-redirect and cookie scope: public booking pages set no session cookie; staff cookies stay on the portal host only. Subdomain takeover: removing a host removes its row, not the client's DNS; the UI warns clients to delete their record.

## 13. Compliance
Not applicable beyond certificate authority rules (Let's Encrypt subscriber terms). Client domain ownership is proven by the TXT record.

## 14. Observability
Metrics: ask allowed and denied counts, verify success rate, hosts by status. Alert: denied spike, endpoint non-200 on health probe, any `active` host whose DNS no longer points to us for 24 hours. Screen: Admin → Domains.

## 15. Test plan
| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-2-10-A1 | integration | `tests/integration/hosts-model.test.ts` | an `active` hostname resolves to its tenant only; other tenants' pages 404 on it |
| SPEC-2-10-A2 | integration | same | the same hostname cannot be added twice (case, trailing dot, punycode variants collapse) |
| SPEC-2-10-A3 | integration | `tests/integration/hosts-ask.test.ts` | ask returns 200 only for `dns_verified`, `cert_pending`, `active`; 404 for `pending_dns`, `cert_failed`, `dns_lost`, `removed`, unknown, reserved |
| SPEC-2-10-A4 | integration | same | wrong or missing secret returns 401; malformed domain 400; no body reflected |
| SPEC-2-10-A5 | integration | same | removing a host makes ask return 404 immediately (cache bypass on removal) |
| SPEC-2-10-A6 | integration | same | TXT proof required: CNAME alone cannot be marked `dns_verified` (the staff action refuses without the TXT match) |
| SPEC-2-10-A7 | integration | same | `CUSTOM_DOMAINS_ENABLED=false` returns 404 for a `dns_verified` host |
| SPEC-2-10-A8 | unit | `tests/unit/host-validation.test.ts` | hostname grammar, IDN to punycode, reserved list, length limits |
| SPEC-2-10-A9 | unit | `tests/unit/reserved-hosts.test.ts` | every hostname in `crm/deploy/Caddyfile` is in `RESERVED_HOSTS` |
| SPEC-2-10-A10 | integration | `tests/integration/hosts-model.test.ts` | suspended tenant's host 404s |
| SPEC-2-10-I1..I3 | isolation | section 4 | |

## 16. Acceptance
1. A custom hostname serves only its own tenant and 404s for others (A1).
2. A hostname can map to only one tenant (A2).
3. The ask endpoint says yes only for `dns_verified`, `cert_pending` or `active`, non-reserved hosts and no on anything else (A3, A5, A10).
4. A client cannot claim a domain without proving DNS control (A6).
5. The kill switch stops certificate requests for all custom hosts (A7).
6. No Caddy or DNS change is made by this spec's build thread: the design and diff are delivered for a yes (process check).

## 17. Rollout and rollback
Order: migration 1143; code with flag off; staging with a fake DNS resolver; **then, as separate named yeses**, (a) the Caddyfile edit and reload on the VPS, (b) `HOST_ASK_SECRET` set by Abdullah, (c) flag on, (d) first real hostname. Rollback: flag off (instant, stops new certificates), revert the Caddy block and reload, code, migration down. Data lost: host rows (clients re-add them). Existing certificates stay in Caddy storage until they expire.

## 18. Open questions
OQ-15 (Caddy version, on-demand TLS config, apex and www handling, storage), OQ-16 (which Kynetic address pages run on before custom domains). See `OPEN-QUESTIONS.md`.
