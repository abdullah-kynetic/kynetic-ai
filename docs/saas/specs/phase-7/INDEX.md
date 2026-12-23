# Phase 7 specs: index

Status as of 2026-12-16. Only three Phase 7 specs are active. The rest are parked by **DN-25** (2026-12-15: the portal is features of Kynetic's growth consulting service, not a standalone SaaS; clients never log into n8n or build their own workflows; self-serve signup and resale plans wait unless Abdullah reverses this).

| Spec id | Module | State | File |
|---|---|---|---|
| SPEC-7-01 | Snapshots v2 | Parked by DN-25. | none |
| SPEC-7-02 | Self-serve signup | Parked by DN-25. | none |
| SPEC-7-03 | Plans and entitlements | Parked by DN-25. | none |
| SPEC-7-04 | White-label | Parked by DN-25. (Custom domains, a part of white-label, are active as SPEC-7-05 because DN-10 was answered.) | none |
| SPEC-7-05 | Custom domains | Decisions recorded 2026-12-15. OQ-7-01 answered (option A; production Caddy, firewall and DNS change is an execution-time gate). Open before build start: OQ-7-02, 03. | `SPEC-7-05-custom-domains.md` |
| SPEC-7-06 | Agency sub-account switching | Parked by DN-25. (Staff "view as client" already exists [code: `impersonation/`].) | none |
| SPEC-7-07 | Help and onboarding | Parked by DN-25. | none |
| SPEC-7-08 | Platform admin | Decisions recorded 2026-12-15 (OQ-7-08 written client confirmation; OQ-7-10 add `legal_hold_at`). Ready to build. | `SPEC-7-08-platform-admin.md` |
| SPEC-7-09 | Public API and webhooks for clients | Parked by DN-25. | none |
| SPEC-7-10 | Scale and cost review | Decisions recorded 2026-12-15 (OQ-7-13 working values 4 h downtime, 24 h data loss). Ready to build. | `SPEC-7-10-scale-cost-review.md` |
| SPEC-7-11 | Offboarding export checks and retention legal hold (checklist S1-22) | Built 2026-12-23. | `SPEC-7-11-offboarding-export-checks.md` |

## How the three fit together

- SPEC-7-05 adds `tenant_hosts` and serves public pages on a client hostname. Its staff overview is the Domains tab of SPEC-7-08.
- SPEC-7-08 adds the staff-only `/admin/platform` area and the per-client size report. Its nightly size snapshots feed SPEC-7-10.
- SPEC-7-10 uses SPEC-7-08's snapshots and deletion path to load test with synthetic tenants and to produce the per-client cost report and the managed-Postgres trigger memo.

Build threads (from `BUILD-EXECUTION.md`): T7-A builds SPEC-7-05, T7-B builds SPEC-7-08 and 7-10. They can run together because T7-A touches `crm/src/server/hosts/` and the Caddy files (Abdullah's yes needed) and T7-B touches `crm/src/app/admin/platform` and `crm/scripts/`. The two migrations must take consecutive numbers; the thread that merges second renumbers its file.

## Rules these specs follow

Design only. No Caddy, DNS, firewall, secrets, deploy, provider or outbound change was made while writing them. Every claim about the code is tagged [code] when read in the repo; facts I could not check are tagged [K] or [unknown], and numbers I propose are tagged [proposal]. Pricing is not set (DN-19), so nothing here prices anything.

## What this thread found that needs attention

1. The current production edge is Cloudflare in front, Caddy serving a Cloudflare Origin CA certificate, and port 443 firewalled to Cloudflare ranges [code: `crm/deploy/prod/Caddyfile`, `crm/deploy/prod/README.md`]. DN-10's chosen mechanism (Caddy on-demand TLS with a certificate authority) needs custom domains to reach the server directly, which conflicts with that firewall rule. See OQ-7-01.
2. Phase 2 (T2-A) is supposed to create the hostname mapping table first. SPEC-7-05 defines the whole table so the two do not drift; see OQ-7-02.
