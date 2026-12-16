# SPEC-5-07 Accessibility and performance

```
Module: Accessibility and performance   Spec id: SPEC-5-07
Phase: 5                                Status: draft
PRD ids: WCAG 2.2 AA (product decision)  Known issues touched: none new
Depends on: SPEC-5-01, SPEC-5-04, SPEC-5-05 (it constrains them)   Amends: TEST-STRATEGY.md (adds a11y and budget checks)
Approved by / date:
```

## 1. Purpose and non-goals

Public pages and forms are what strangers (often on a phone, on a job site, on slow data) actually touch. This spec sets a measurable accessibility and speed standard for **every public Phase 5 surface**: the hosted form, embedded form, survey page, landing page, and their error and success states. It adds checks that fail the build or the publish when the standard is broken, so quality does not depend on memory.

Non-goals: not a full audit of the logged-in portal (covered by the design system work); no third-party accessibility overlay or widget (they do not make a page accessible); no performance work on admin screens; no legal certification (a legal accessibility statement needs counsel; OQ-5-17).

## 2. Information flow

Not a data flow; it is a set of constraints and checks. Rows of `INFORMATION-FLOW-MAP.md` touched: none change. It touches the **build and publish pipeline**: CI (`bun run verify` plus Playwright job), and the publish checks in SPEC-5-05.

| Step | Writer | Table | Provider | Gate or flag | Event |
|---|---|---|---|---|---|
| 1 CI renders public surfaces and runs checks | CI job | none | none | none | none |
| 2 Publish-time checks (static) | `publishLandingPage`, `publishForm` | `page_check_results` (below) | none | `module forms/sites` | none |
| 3 Weekly synthetic check of live public pages | job `public.audit` | `page_check_results` | none (loads own pages, loopback) | flag | `monitor.check` result |

## 3. Data model

Migration: provisional `1166_public_surface_checks.sql`. Rollback: `DROP TABLE page_check_results`.

`page_check_results`: `id` uuid PK, `tenant_id` uuid, `surface_kind` ('form','page','survey'), `surface_id` uuid, `version_id` uuid, `check` text (e.g. `weight`, `heading_order`, `alt_text`, `contrast`, `third_party`, `axe`), `status` ('pass','warn','fail'), `detail` jsonb (≤ 4 KB: numbers and selectors, no visitor data), `checked_at` timestamptz default now(). Index `(tenant_id, surface_kind, surface_id, checked_at desc)`. Append only (no UPDATE grant).

The standards themselves live in code constants (`crm/src/lib/public-surface/budget.ts`), mirrored in this document, so a change to a budget is a reviewed diff.

**Standards (the numbers):**
| Item | Budget |
|---|---|
| Accessibility | WCAG 2.2 level AA, all success criteria that apply to the surface; axe-core rules `wcag2a, wcag2aa, wcag21aa, wcag22aa` with zero `serious` or `critical` violations |
| Page weight, landing page (transferred, first view, compressed) | ≤ 300 KB including images, where images ≤ 200 KB total (hero ≤ 120 KB) |
| Page weight, form page | ≤ 120 KB (no images by default) |
| Page weight, survey page | ≤ 80 KB |
| JavaScript | ≤ 45 KB compressed on public pages, none required to read content; forms must submit without JS (progressive enhancement: native form POST works; JS only improves validation and uploads) |
| Third-party requests | **zero by default**: no analytics, no fonts CDN, no tag managers, no chat widgets, no maps embeds. Fonts are self-hosted subsets. A form with `challenge: turnstile` is the single declared exception |
| Core Web Vitals (lab, mobile profile in CI, throttled 4G, mid-tier CPU) | LCP ≤ 2.5 s, CLS ≤ 0.1, INP ≤ 200 ms (lab proxy: total blocking time ≤ 200 ms) |
| Requests | ≤ 15 on first view |
| Images | `width` and `height` attributes set, `loading=lazy` below the fold, modern formats (webp or jpeg), responsive `srcset` for hero |

## 4. Tenant isolation and RLS

`page_check_results`: ENABLE and FORCE RLS; SELECT `tenant_id = app_tenant_id()` for `kynetic_app`; INSERT for `kynetic_worker` and `kynetic_app` (publish path) with `tenant_id = app_tenant_id()`; no UPDATE or DELETE. Isolation test `ISO-5-07-results`: client A cannot read or write client B rows. The CI checks need no tenant data (they render fixtures on a test tenant).

## 5. API surface

No public routes added. Internal: `runPublishChecks(surface, version)` returns `{ results[], blocking: boolean }`; used by SPEC-5-01 and SPEC-5-05 publish actions. Service API `GET /api/service/page-checks?surfaceId=` scope `forms:read` or `pages:read` returns the latest results (read only). Public pages set the response headers below on every route: `Content-Security-Policy` (SPEC-5-05 policy, per surface), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` for survey pages and `strict-origin-when-cross-origin` for forms and pages, `Permissions-Policy` with camera, microphone and geolocation disabled except `camera` on none (the file field uses the OS picker, not the camera API), `Cache-Control` per surface.

Static checks at publish (blocking unless marked warn): heading order has no skipped levels and exactly one h1 (blocking); every image has non-empty alt or is marked decorative (blocking); link text is not generic ("click here", "read more" alone) (blocking); form fields all have labels and `autocomplete` tokens where a standard one exists (blocking); color pairs from the brand tokens meet 4.5:1 body and 3:1 large text and UI components (blocking); computed weight and request count within budget (blocking over budget, warn above 80 percent); a `<title>` and `lang` attribute present (blocking); target size at least 24 by 24 CSS px with 44 used by default (CSS rule, checked in CI by test); no `autoplay`, no carousel, no content that moves for more than 5 seconds without a pause control (blocking).

## 6. Events and jobs

Job `public.audit` weekly per tenant with published surfaces: renders each published page through loopback (the app's own HTTP, no external call), runs the static checks again plus a weight measurement, writes `page_check_results`. Retry once; on repeated failure it logs and the next week retries; `monitor.check` alerts on any `fail`. No events emitted beyond results. Idempotent (append only; duplicates harmless).

## 7. Outbound and consent

Not applicable because the module sends nothing and records no consent. One related rule: consent checkboxes and wording must pass the same contrast, size and label checks, so the exact wording a visitor sees is also readable (supports SPEC-5-02's "clear and conspicuous").

## 8. Flags and kill switches

`PUBLIC_SURFACE_CHECKS_ENFORCE` env, default `true` for publish checks (blocking); set `false` only in staging experiments. Not a live switch for prod behavior: weakening the budget requires a code change reviewed in a PR (never loosen a check to get green; standing rule). Weekly job flag `PUBLIC_AUDIT_ENABLED` default true (it only reads our own pages).

## 9. Provider contract

Tooling, not a runtime provider: `axe-core` (via Playwright) in CI and in the weekly job (loaded server side against HTML, not in visitors' browsers), Playwright chromium for rendering and weight measurement (preinstalled in the dev environment), Lighthouse CI optional for lab Web Vitals. No webhook. If the tools fail to run in the weekly job the result is `warn` with detail `tool_unavailable`, not a pass.

## 10. UI states

Builder surfaces a **Checks panel** on form and page editors: loading (spinner "Checking"), empty (no checks yet: "Run checks"), error ("Could not run checks. Publishing is blocked until they run." retry), partial (some checks done), success (green list with weights, e.g. "Weight 182 KB of 300 KB"), failures (each with the block or field and how to fix, jump link), no permission (read only), module off (panel hidden), flag off (not applicable). Phone width: panel becomes a bottom sheet with the failing items first. Public-surface design rules that the checks enforce: visible focus ring at least 2 px and 3:1 contrast, focus never hidden under sticky bars (scroll-padding set), labels above inputs, error text next to the field plus a summary at top that receives focus, required fields marked with text not only an asterisk, errors not conveyed by color only, `prefers-reduced-motion` respected, text resizable to 200 percent without loss, reflow at 320 CSS px width without horizontal scroll, `inputmode`, `type=tel`, `type=email` and autocomplete tokens (`given-name`, `family-name`, `tel`, `email`, `street-address`, `postal-code`) used, no CAPTCHA that requires a cognitive test (WCAG 2.2 accessible authentication; the optional challenge must be the non-interactive kind), drag interactions have a click alternative (file field).

## 11. Failure modes

| What fails | What happens | Logged | Alert | Hand repair |
|---|---|---|---|---|
| Check tool crashes in CI | CI fails (never skipped) | CI log | none | rerun, fix tool |
| Check tool unavailable in weekly job | `warn` result `tool_unavailable` | yes | monitor after 2 weeks | fix environment |
| Image added later pushes page over budget | next publish blocked; weekly job marks `fail` | result row | alert | resize image |
| Brand color change breaks contrast | publish blocked with the pair named | | none | change color |
| False positive from a check | owner or admin cannot override a blocking check; Kynetic staff can add a documented, tenant-specific `waiver` row with reason and expiry (an admin action, audited), never a global loosening | audit | none | waiver |
| Third-party script added by a client through a future feature | CSP blocks it; publish check `third_party` fails | | | remove |
| Provider down, duplicate webhook, worker crash, tenant over cap, tenant suspended | not applicable (no external provider; job is idempotent; suspended tenant pages are 404 and skipped by the audit) | | | |
| Bad input | schemas refuse before checks run | | | |
| Clock or timezone | not applicable | | | |

## 12. Security and privacy

Data classes: check results contain selectors and numbers, never visitor data. The weekly job requests only the tenant's own public URLs from loopback. No cookies set on public pages. No fingerprinting. Never log page body content. Third-party blocking is also a privacy control (no visitor data leaves to ad or analytics vendors by default).

## 13. Compliance

ADA Title III exposure for business websites and similar state laws; WCAG 2.2 AA is the working standard and the Terms and sales material must not claim "fully accessible" or "ADA compliant" (claims need counsel; OQ-5-17). Section 508 is not applicable (not a federal contract). Page-weight budget is a business standard, not a legal one.

## 14. Observability

Metrics: pass and fail counts by check, page weight trend per surface, count of waivers. Alerts: any `fail` in the weekly audit; CI trend. Admin: Checks panel (client), a staff table of failing surfaces across tenants (`va` and admin only).

## 15. Test plan

| Test id | Level | File | Asserts |
|---|---|---|---|
| SPEC-5-07-A1 | e2e | `crm/tests/e2e/public-a11y.spec.ts` | axe-core scan of hosted form, survey page and each landing template, at 390 and 1440 px, in light and dark where themed, finds zero serious or critical violations; also scans the error, success and expired states |
| SPEC-5-07-A2 | e2e | `public-budget.spec.ts` | transferred weight of each template with its seed content is within budget; request count ≤ 15; zero requests to a non-self origin (network log) |
| SPEC-5-07-A3 | e2e | `public-a11y.spec.ts` | keyboard-only completion of the form, survey and CTA; focus order matches visual order; focus is visible and never hidden by the sticky bar |
| SPEC-5-07-A4 | e2e | `public-a11y.spec.ts` | with JavaScript disabled, the form still submits and the page content is readable |
| SPEC-5-07-A5 | unit | `public-checks.test.ts` | each static check fails on a fixture that breaks it (skipped heading, missing alt, generic link text, low contrast pair, unlabeled input, over-weight page) and passes on a fixture that satisfies it |
| SPEC-5-07-A6 | integration | `public-checks.test.ts` | publish actions refuse when any blocking check fails and the refusal names the item; cannot be bypassed by the API route |
| SPEC-5-07-A7 | integration | `public-headers.test.ts` | every public route returns CSP, `nosniff`, referrer and permissions headers as specified; survey pages return `no-referrer` |
| SPEC-5-07-A8 | e2e | `public-a11y.spec.ts` | at 320 px width there is no horizontal scroll; at 200 percent zoom nothing is clipped; `prefers-reduced-motion` removes transitions |
| SPEC-5-07-A9 | integration | `public-audit-job.test.ts` | weekly job writes results, is safe to run twice, and skips suspended tenants |
| SPEC-5-07-A10 | isolation | `isolation.test.ts` | ISO-5-07-results |
| SPEC-5-07-A11 | integration | `public-checks.test.ts` | a waiver needs a reason and expiry, is audited, and expires; there is no global switch that disables a check |
| SPEC-5-07-A12 | e2e | `public-a11y.spec.ts` | target sizes measured by script are at least 24 by 24 CSS px, controls 44 px |

A manual check is also recorded in the spec's closing report: screen reader pass (VoiceOver on iPhone and NVDA or VoiceOver on desktop) of the form and landing page, by a person, once per template release (axe finds only part of the problems). Screenshots at desktop and 390 px are attached to the PR (PROTOCOL: pages get screenshots and an accessibility scan; looks are judged by a person).

## 16. Acceptance

1. SPEC-5-07-A1: every public surface and state has zero serious or critical axe violations at phone and desktop widths.
2. SPEC-5-07-A2: pages stay within their weight and request budgets and call no third-party origin.
3. SPEC-5-07-A3: everything works by keyboard with a visible, unobscured focus.
4. SPEC-5-07-A4: forms work without JavaScript.
5. SPEC-5-07-A5: each static check demonstrably fails when its rule is broken.
6. SPEC-5-07-A6: publishing is blocked by any failing blocking check, by every route.
7. SPEC-5-07-A7: security and privacy headers are present on all public routes.
8. SPEC-5-07-A8: reflow, zoom and reduced-motion hold.
9. SPEC-5-07-A9: the weekly audit is idempotent and tenant-aware.
10. SPEC-5-07-A10: results are tenant isolated.
11. SPEC-5-07-A11: waivers are narrow, audited and temporary; no global loosening.
12. SPEC-5-07-A12: touch targets meet the size rule.

## 17. Rollout and rollback

Build the checks and CI jobs **first** within Phase 5 (before SPEC-5-01 and -05 UI) so every later PR is held to them. Order: 1166 after 1165 (or earlier; it has no dependency on other Phase 5 tables other than uuids). Flags: enforcement on from the first PR. Rollback: dropping the table loses history only; the CI checks are code and stay. Do not roll back by disabling a check. Runbook `docs/runbooks/deploy.md`.

## 18. Open questions

- OQ-5-17: wording of any accessibility statement and what the Terms and sales pages may claim (counsel, DN-09 list). Not blocking build.
- OQ-5-18: confirm the page weight budgets (300, 120, 80 KB) and the 45 KB script limit. Not blocking; recommendation stands.
- OQ-5-19: who performs the manual screen-reader pass (Abdullah or a hired tester). Blocking only for the verified label, not the build.
