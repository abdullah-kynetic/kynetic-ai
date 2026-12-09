# Phase 7: Productize

Goal: a new client account can be created from a snapshot, with its own branded domain, plan and billing, with no staff steps beyond approval. Estimate 5 to 7 weeks [proposal].

Entry: Phase 6 exit; DN-10 (custom domains), DN-11 (plans and pricing).

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-7-01 | Snapshots v2 | Extend `account_templates` (config only today [code]) to include workflows, forms, pages, pipelines, custom fields, templates, services; versioned; apply is idempotent and shows a diff before applying |
| SPEC-7-02 | Self-serve signup | Public signup or invite-only decision, email verification, plan selection, Stripe checkout, tenant creation, first-run checklist; abuse controls |
| SPEC-7-03 | Plans and entitlements | Plan to module and limit mapping (`tenant_modules`, caps); upgrade and downgrade rules; what happens to data on downgrade |
| SPEC-7-04 | White-label | Per-tenant logo, colors, email sender, domain; Kynetic branding removable by plan |
| SPEC-7-05 | Custom domains | Hostname to tenant mapping, TLS issuance, DNS verification UI, redirect rules, failure states (DN-10) |
| SPEC-7-06 | Agency sub-account switching | Staff and agency users move between client accounts; audit log of every switch (`impersonation/` exists [code]) |
| SPEC-7-07 | Help and onboarding | In-app help, checklist per niche, status page link |
| SPEC-7-08 | Platform admin | Plan, usage, health per tenant; suspend, resume; export and delete with the offboarding runbook; DB size per client report |
| SPEC-7-09 | Public API and webhooks for clients | Client-scoped keys (scopes exist [code]), outbound webhooks with signing and retries, documentation |
| SPEC-7-10 | Scale and cost review | Load test with N tenants, connection pool limits (`getDb` max 10, `getWorkerDb` 5, `getAuthDb` 5 [code]), the managed-Postgres trigger from the 2026-12-08 decision (revisit when real client data volume or uptime need justifies it) |

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-7-01-A1 | Applying the same snapshot twice produces no duplicates | integration |
| SPEC-7-01-A2 | A snapshot never copies contacts, messages, secrets, or consent records | integration |
| SPEC-7-05-A1 | A custom hostname serves only its own tenant and 404s for others | isolation |
| SPEC-7-03-A1 | Downgrading a plan turns off modules above it without deleting their data | integration |
| SPEC-7-02-A1 | Signup creates exactly one tenant per verified email under concurrent submits | integration |

## Failure modes

TLS issuance fails; DNS misconfigured; a customer moves domains; plan limit reached mid-month; tenant deleted while jobs are queued (jobs no-op on missing tenant).

## Exit gate

End-to-end: create a client from a niche snapshot on a custom domain, take a test payment, send a real test text, and offboard with export, with no manual database edits.
