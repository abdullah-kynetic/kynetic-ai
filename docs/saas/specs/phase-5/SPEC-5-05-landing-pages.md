# SPEC-5-05 Landing pages

```
Module: Landing pages               Spec id: SPEC-5-05
Phase: 5                            Status: draft
PRD ids: F-76                       Known issues touched: KI-042
Depends on: SPEC-5-01, SPEC-5-07; custom domains arrive in Phase 7 (DN-10)   Amends: Caddy host mapping design stays in Phase 2 (no change here)
Approved by / date:
```

## 1. Purpose and non-goals

Give a client a simple, fast, template-based landing page with a few blocks (hero, proof, form, booking), published on a portal path now and on a custom domain later. The page exists to convert a visitor into a lead through the SPEC-5-01 form or into an appointment through the Phase 2 booking page. It is not a website builder.

Non-goals: no freeform page editor or arbitrary HTML, CSS or script injection; no funnels, no A/B tests, no multi-page sites, no blog, no e-commerce; no custom domain handling (Phase 7, DN-10); no page that invents proof: **testimonials, review counts and "past client" claims must come from real records or be typed by the client, and the builder never generates fake reviews, revenue or client names** (standing rule).

## 2. Information flow

Rows touched: **A1** (page is one of the lead sources, adds `landingUrl` attribution), booking flow (Phase 2) via the booking block.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 Create from template | `createLandingPage` | `landing_pages`, `landing_page_versions` | none | module `sites` | `page.drafted` |
| 2 Upload images | `uploadPageAsset` | `page_assets` + R2 | R2 | size and type limits | none |
| 3 Publish | `publishLandingPage` | `landing_page_versions.published_at`, `landing_pages.published_version_id` | none | checks (below) | `page.published` |
| 4 Visitor loads | `GET /p/:tenantSlug/:pageSlug` | read only (render from frozen version, cached) | none | flags | none |
| 5 Visitor submits form block | SPEC-5-03 | | | | `form.submitted` with `attribution.landingUrl` |

## 3. Data model

Migration: provisional `1224_landing_pages.sql`. Rollback: drop `page_assets`, `landing_page_versions`, `landing_pages` in order (R2 asset objects under `<tenant>/pages/` need the purge command).

`landing_pages`: `id`, `tenant_id`, `slug` (`^[a-z0-9-]{3,60}$`, unique `(tenant_id, slug)` where not archived), `name`, `template_key` (check in the shipped list), `status` ('draft','published','unpublished','archived'), `published_version_id`, `seo_title` (max 70), `seo_description` (max 160), `noindex` (bool default true until the client turns indexing on), `created_at`, `updated_at`, `archived_at`.

`landing_page_versions` (immutable after publish): `id`, `tenant_id`, `page_id`, `version`, `blocks jsonb` (strict schema, ≤ 128 KB), `blocks_sha256`, `published_at`, `created_by`. Block types and fields (all text plain, no HTML):
- `hero`: `headline` (≤ 90), `subhead` (≤ 200), `imageAssetId?` (alt text required), `ctaLabel`, `ctaTarget` ('form'|'booking'|'phone').
- `proof`: `items[]` up to 6 of `{ kind: 'review'|'stat'|'license'|'photo', text (≤ 280), source?, assetId? }`; `kind='review'` must carry `reviewId` pointing to a real review row (or `typedByClient: true` with the client's own attestation checkbox stored in `blocks`); no star-filtering rule in SPEC-5-04 applies equally (the page may show chosen reviews, which is the client's own marketing choice, but never fabricated ones).
- `form`: `formId` (must be a published form of the **same tenant**).
- `booking`: `bookingLinkId` (Phase 2) and label; if Phase 2 is not live the block is unavailable in the builder.
- `text`: heading plus up to 800 chars.
- `footer`: business name, phone, address, licence line, Privacy and Terms links (required; publish refused if missing).

`page_assets`: `id`, `tenant_id`, `page_id`, `storage_key` (`<tenant>/pages/<page_id>/<asset_id>.<ext>`), `detected_type` (jpeg, png, webp only; svg is refused), `width`, `height`, `size_bytes` (≤ 3 MB), `alt_text` (required, ≤ 200), `created_at`. Images are resized server side to max 1600 px wide on upload (stored derivative only; original discarded) to meet the weight budget (SPEC-5-07).

Templates (code, not database): `remodeler-lead` (hero, proof, form, footer), `remodeler-booking` (hero, booking, proof, footer), `simple-contact` (hero, text, form, footer). Shipping a template is a code change reviewed under SPEC-5-07.

Backfill: none.

## 4. Tenant isolation and RLS

Four tables ENABLE and FORCE RLS; SELECT `tenant_id = app_tenant_id()` for `kynetic_app` and `kynetic_worker`; INSERT and UPDATE for `owner` and `admin` through `kynetic_app` with `NOT app_read_only()`; versions immutable by trigger once `published_at` is set; no DELETE. Public render uses SECURITY DEFINER `public_page_by_slug(tenant_slug, page_slug)` returning only the published version and the asset list for that version. **Cross-reference rule:** a trigger on `landing_page_versions` insert/update checks that every `formId`, `assetId`, `reviewId` and `bookingLinkId` in `blocks` belongs to the same `tenant_id` (the trigger resolves ids with a tenant filter and raises if any is not found). The asset URL served to the public is a 1-hour signed R2 URL or a cached copy under the tenant prefix, never a path built from user input.

Isolation tests: `ISO-5-05-pages`, `ISO-5-05-versions`, `ISO-5-05-assets` (A cannot read B); `ISO-5-05-crossref` publishing a block that references tenant B's form id, asset id or review id fails; `ISO-5-05-public-fn` slug collision across tenants returns only the right tenant's page.

## 5. API surface

| Route | Method | Auth | Input | Output | Errors | Limit | Idempotency |
|---|---|---|---|---|---|---|---|
| `/p/:tenantSlug/:pageSlug` | GET | public | none | HTML (server rendered, no client framework needed to read) | 404 unpublished, module off, tenant suspended | CDN cache `s-maxage=300, stale-while-revalidate=86400`; per-IP `page_view_ip` 300 per 60 s | n/a |
| Server actions `createLandingPage`, `saveLandingDraft`, `publishLandingPage`, `unpublishLandingPage`, `archiveLandingPage` | n/a | owner or admin | schema | rows | `VALIDATION_FAILED` (names the failing block), `CONFLICT` | `apiUser` | publish by `(page, expectedVersion)` |
| `POST /api/pages/:pageId/assets` | POST | owner or admin session | multipart image | asset row | 413, 415, 400 missing alt text | `exportImportTenant`-style 30 per hour | by sha256 per page |
| `GET /api/service/pages`, `POST /api/service/pages/:id/publish` | | scopes `pages:read`, `pages:write` | | | | existing | by expectedVersion |

MCP tools: `list_landing_pages`, `publish_landing_page`. Publish checks (all must pass): footer block present with Privacy and Terms links; every image has alt text; a form block references a published form with consent wording pinned if the form can lead to texts; `seo_title` set; no block over its limits; page passes the **performance budget check** (SPEC-5-07: computed weight at publish ≤ budget) and the **static a11y check** (heading order, alt text, link text not "click here").

Cache purge: publish and unpublish call a purge by URL in the CDN adapter if one is configured; otherwise the 300 s cache TTL bounds staleness (acceptable; stated to the user in the UI).

## 6. Events and jobs

`page.drafted`, `page.published`, `page.unpublished` with `{ pageId, versionId }`, emitted in the write transaction. Subscribers: audit log; sitemap rebuild job (below). Job `pages.sitemap` per tenant when a page with `noindex=false` publishes: regenerates `/p/:tenantSlug/sitemap.xml` (idempotent, overwrites). Image processing runs inline in the upload request (≤ 3 MB, bounded), not in a queue; failure returns 422 and stores nothing.

## 7. Outbound and consent

The page itself sends nothing. A page's form block follows SPEC-5-02 (consent boxes unticked, wording pinned). Phone CTA is a `tel:` link only (the visitor calls; nothing is dialed by the system). The booking block may cause a confirmation message after booking: that is Phase 2 and goes through the gate with its own consent basis (booking contact detail entry plus wording). No outbound from this module.

## 8. Flags and kill switches

Module `sites` (new key), default off. `PAGES_PUBLIC_ENABLED` env default false in prod (503 static page). Per-page `status`. `noindex` default true so unfinished pages do not appear in search. Turned on by Abdullah or an admin per tenant.

## 9. Provider contract

R2 via `StorageAdapter` for assets (same timeouts and errors as SPEC-5-06; failure on upload returns 503 and stores no row). CDN purge adapter `CachePurgeAdapter.purge(urls)` optional; stub is a no-op that records calls; real is not specified until a CDN is chosen (OQ-5-14). No webhook. Replay: publish idempotent by expected version.

## 10. UI states

Builder `/pages`, `/pages/:id`: loading skeleton; empty "No pages yet. Pick a template." with three template cards; error retry; partial (publish blocked with a checklist: each failing check names its block, jump link); success "Published. Live at <url>. Updates can take up to 5 minutes to show." with copy link; no permission read-only; module off hidden; flag off banner "Public pages are paused"; phone width: the editor is a vertical block list with a "Preview at phone width" toggle (the preview is always 390 px by default since most visitors are on phones). Public page: all blocks stack in one column at 390 px; sticky bottom CTA bar (call or form) with 44 px target; reduced motion respected; no carousels, no autoplay video; unpublished or missing page shows a neutral 404 with the client's name only if known. Design tokens come from the client's brand profile (`update_branding`) with contrast verified at publish (AA check fails the publish if brand colors give contrast below 4.5:1 for body text).

## 11. Failure modes

| What fails | User sees | Logged | Retries | Alert | Hand repair |
|---|---|---|---|---|---|
| Page published with a broken form (form archived after) | form block shows "This form is not available. Call us." with the phone number; page stays up | `page.form_unavailable` | none | owner notification | republish with a live form |
| Publish with block referencing another tenant's asset or form | refused, names the block | `page.publish_refused` | none | none | fix block |
| Asset upload fails | upload error, nothing stored | | user | alert if R2 down | none |
| Provider down (R2 at render) | pages are server rendered with assets as signed or cached URLs; image fails to load, page text still works | `page.asset_unavailable` | n/a | alert | none |
| Duplicate publish click | one version published | | | | |
| Worker crash mid sitemap | stale sitemap | job error | retry | monitor | rerun |
| Tenant over cap | assets refused at storage cap (same as SPEC-5-06 cap) | | | | |
| Tenant suspended | 404 | | | | |
| Bad input | block-level errors | | | | |
| Clock or timezone | all UTC | | | | |
| Slug taken or reserved word (`admin`, `api`, `sitemap`) | refused with message | | | | |

## 12. Security and privacy

Data classes: marketing content (public once published), images (may show homes or people; client attests rights to use photos; stored as derived images only), no PII except what the client types into proof items (customer first names only; builder warns against last names and phone numbers; publish refuses a proof item containing a phone-like or email-like string). Secrets: none. All text is escaped on render; no raw HTML, no `javascript:` links (link targets limited to `https:`, `tel:`, `mailto:`); CSP: `default-src 'self'; img-src 'self' <asset host>; frame-src 'self'` (form is rendered inline or as same-origin iframe, no third-party origin by default). Clickjacking: `frame-ancestors 'none'` for pages. Never log page text or visitor IPs beyond rate-limit hashes. Page analytics: only server counters of views; no cookies set by public pages (so no cookie banner needed for the page itself; if a client adds third-party tracking later that is a separate decision under SPEC-5-07's rule).

## 13. Compliance

Truthful advertising: proof items must be real (FTC rules on fake reviews and endorsements; standing rule against invented clients, calls or reviews). Licensing: contractors in many states must show a licence number in ads; the footer block has a licence field and a per-state warning "Your state may require a licence number on advertising" (counsel or client confirmation; OQ-5-15). Accessibility: SPEC-5-07. Privacy policy link required (consent and CCPA). Business-state restriction (no Florida or Oklahoma owners) applies to **who Kynetic serves**, enforced at tenant onboarding, not here. Counsel: licence display rules by state.

## 14. Observability

Counters: `page_views` (server side), `page_form_submits`, conversion rate (submits per views), `page_publish_refused`. Alerts: page returning 5xx; published page whose form block points at an unpublished form; page weight over budget at publish. Admin: "Pages" kind on the Runs page; per-page view and conversion figures for the client.

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-05-A1 | isolation | `crm/tests/integration/isolation.test.ts` | a page for tenant A cannot reference tenant B form, asset, review or booking ids (publish refused, trigger raises); ISO-5-05 set |
| SPEC-5-05-A2 | integration | `crm/tests/integration/landing-pages.test.ts` | publish is refused without footer links, without image alt text, with a missing form reference, with an over-budget page |
| SPEC-5-05-A3 | integration | same | published version is immutable; editing makes version N+1; the live URL serves the old one until publish |
| SPEC-5-05-A4 | integration | same | rendered HTML contains no raw HTML from block text, no `javascript:` links, and the CSP header equals the specified policy |
| SPEC-5-05-A5 | integration | `page-assets.test.ts` | SVG, oversize and mislabelled images are refused; stored key is `<tenant>/pages/<page>/<uuid>.<ext>`; width is capped at 1600 |
| SPEC-5-05-A6 | integration | `landing-pages.test.ts` | a `review` proof item without a real `reviewId` or attestation is refused; a proof item with a phone number or email is refused |
| SPEC-5-05-A7 | integration | `landing-pages.test.ts` | archiving the form after publish leaves the page up with the fallback message and a notification row |
| SPEC-5-05-A8 | integration | `landing-pages.test.ts` | module off, flag off and suspended tenant return 404, 503 and 404 |
| SPEC-5-05-A9 | integration | `landing-pages.test.ts` | slug collision across tenants resolves correctly; reserved slugs refused |
| SPEC-5-05-A10 | integration | `landing-pages.test.ts` | form submitted from a page stores `attribution.landingUrl` equal to the page URL (flows into SPEC-5-03) |
| SPEC-5-05-A11 | e2e | `crm/tests/e2e/landing-pages.spec.ts` | 390 and 1440 px screenshots reviewed; axe scan no serious or critical findings; keyboard path to the CTA |
| SPEC-5-05-A12 | integration | `landing-pages.test.ts` | brand colors with body-text contrast under 4.5:1 fail the publish check |

## 16. Acceptance

1. SPEC-5-05-A1: a page for tenant A can never reference tenant B's assets, forms, reviews or booking links.
2. SPEC-5-05-A2: an incomplete or over-budget page cannot be published.
3. SPEC-5-05-A3: published versions are immutable and edits are staged.
4. SPEC-5-05-A4: no script or raw HTML can be injected through page content.
5. SPEC-5-05-A5: only safe, resized images are stored under the tenant prefix.
6. SPEC-5-05-A6: proof items are real or attested, and carry no phone or email text.
7. SPEC-5-05-A7: a broken form does not break the page.
8. SPEC-5-05-A8: kill switches and suspended tenants work.
9. SPEC-5-05-A9: slugs behave per tenant.
10. SPEC-5-05-A10: page attribution reaches the lead.
11. SPEC-5-05-A11: the page passes the phone, desktop and accessibility checks.
12. SPEC-5-05-A12: low-contrast brand colors cannot be published.

## 17. Rollout and rollback

Order: after 1222 and SPEC-5-07's budget tooling. Flags: `PAGES_PUBLIC_ENABLED=false`, module `sites` off; enable on the Kynetic tenant first and publish one test page marked `noindex`; real clients later after Abdullah's yes. Custom domains are not in this release. Runbook `docs/runbooks/deploy.md`. Rollback: set `PAGES_PUBLIC_ENABLED=false` (all pages 503 at once) or unpublish a page; revert PR. Dropping tables loses page content; assets stay in R2 until purged.

## 18. Open questions

- OQ-5-14: which CDN or cache purge, if any (Cloudflare is in front of DNS already). Not blocking; TTL covers it.
- OQ-5-15: licence-number display rules by state (counsel or client responsibility). Not blocking.
- OQ-5-16: path form `/p/:tenantSlug/:pageSlug` accepted until Phase 7 custom domains, with `noindex` default true.
