# SPEC-4-S1-03: Recipe settings endpoint

```
Module: Recipe settings endpoint     Spec id: SPEC-4-S1-03
Phase: 4 (Stage 1, DN-06)            Status: approved
PRD ids: F-70            Known issues touched: none
Depends on: none (reads existing tables)   Amends: PHASE-4 "Stage 1" rule 3
Approved by / date: Abdullah, 2026-12-15 (thread message, 7:15 PM PT)
```

## 1. Purpose and non-goals
Stage 1 rule 3: shared parameterized recipes, with each client's settings living in the portal. This spec defines how an n8n recipe reads one client's settings for one recipe, and how those settings are validated and versioned.
Non-goals: no settings editor for clients in n8n; no secrets in settings; no workflow definitions (that is SPEC-4-03, deferred); writes happen through the portal UI and the owner's service API only.

## 2. Information flow
Owner or client edits settings in the portal -> `automations.config` row updated and audited -> n8n recipe calls `GET /api/service/recipes/{key}/settings` at the start of each run -> recipe uses values, never caches longer than a run -> run log-back (SPEC-4-S1-04) records `settingsVersion` used.
Existing reads this builds on: `service-api/automations.ts` (`listServiceAutomations`, `setServiceAutomation`, scopes `settings:read`, `automation:write`), `automations/service.ts` (`automation_templates`, `automations`, six template keys today), `contact-policy` reads, `service-api/settings.ts`.

## 3. Data model
Decision [proposal]: reuse `automations` (`kind='template'`, `template_key`, `enabled`, `config jsonb`) rather than a second table, so there is one place a recipe's on/off and settings live.
- Add `config_version int not null default 1` to `automations`, incremented by a trigger or in the service function on every config change; add `config_hash text` for quick compare. Rollback: drop both columns.
- New rows in `automation_templates` per niche recipe (`S1` etc. from NICHE-SYSTEMS-SPEC); the zod `templateKeySchema` in `automations/service.ts` becomes a registry module `automations/recipe-registry.ts` [proposal] mapping key to `{ moduleKey, settingsSchema, defaults, agent: boolean }`. A test asserts the registry keys equal the `automation_templates` rows.
- Migration number reserved at build time.

## 4. Tenant isolation and RLS
`automations` already has tenant RLS. The route runs in `withServiceTenant`. Test: client A's token reads only A's settings; asking for a recipe A has not enabled returns `enabled:false` with defaults, never B's values.

## 5. API surface
`GET /api/service/recipes/:key/settings`
- Auth: client token, scope `settings:read` (existing).
- Output: `{ ok:true, data:{ key, enabled, settingsVersion, configHash, settings:{...validated, with defaults applied...}, tenant:{ timezone, businessHours, brandName, quietHoursNote }, gate:{ ruleVersion }, agent:{ approved:boolean, evalReportId:null|uuid } } }`
- `settings` is exactly the registry schema's output; unknown stored keys are dropped. If stored config fails validation the route answers `enabled:false` plus `error:'invalid_config'` (never partial values), and raises an alert.
- Rate limit: existing `serviceRead`.
- Errors: 404 unknown recipe key, 401, 403, 429.
- Writes: `PUT /api/service/recipes/:key/settings` with scope `automation:write` (existing), `ifMatchVersion` required, validated by the same schema, audited (`audit()`), emits `recipe.settings_changed` (version 1). The client-facing editor is a portal screen, not n8n.
- MCP tools: `get_recipe_settings`, `set_recipe_settings` (SPEC-4-10).

## 6. Events and jobs
`recipe.settings_changed` (ids and version only). On disable, pending runs for that recipe are cancelled by the existing toggle behavior (`setAutomationEnabled` cancels pending runs) and n8n is told through `consent.changed`-style cancel events [see Q7].

## 7. Outbound and consent
Reading settings sends nothing. Settings may include message templates; those are only used by sends that still go through SPEC-4-S1-01. Templates are stored text, validated for length and for merge-field names from an allow-list, so a setting can never contain a URL to an unapproved domain [proposal].

## 8. Flags and kill switches
Per-recipe module via `tenant_modules` (`moduleSatisfied`) and the `enabled` toggle. Default `enabled=false`. Agent recipes also need `agent.approved` (SPEC-4-09) or the route returns `enabled:false`.

## 9. Provider contract
None.

## 10. UI states
Portal "Automations" screen per recipe: form generated from the registry schema (labels in plain words), version and "last changed by", test-send disabled in stub mode with the reason shown, "module off" state links to modules. States: loading, empty (recipe never configured, defaults shown), invalid stored config (banner), no permission (only roles with `automations.toggle`), phone width. WCAG 2.2 AA.

## 11. Failure modes
| What fails | Sees | Logged | Retry | Alert | Repair |
|---|---|---|---|---|---|
| Invalid stored config | recipe disabled, banner | audit + run step | none | yes | edit and save |
| Stale write | 409 with current version | none | caller re-reads | none | n/a |
| Module off | `enabled:false` | none | none | none | turn module on |
| Settings read fails in n8n | recipe aborts before any send | run log-back | n8n retry | `monitor.check` | n/a |
| Tenant suspended | `enabled:false` | none | none | none | unsuspend |

## 12. Security and privacy
No secrets or personal data in settings. Settings reads are not cached by the portal CDN (`Cache-Control: no-store`, as `send-state` does).

## 13. Compliance
Settings that influence compliance (quiet hours, caps) can only tighten the gate; the route returns them but the gate does not read n8n copies. Anything counsel must review (reactivation scripts) is flagged `needsCounsel` in the registry so the recipe cannot be enabled until KI-002 is cleared [proposal].

## 14. Observability
Version used per run (SPEC-4-S1-04). Audit rows for writes. Alert on `invalid_config`.

## 15. Test plan
| Id | Level | File [proposal] | Asserts |
|---|---|---|---|
| A1 | unit | `tests/unit/recipe-registry.test.ts` | registry keys equal template rows; every schema has defaults that validate |
| A2 | integration | `tests/integration/recipe-settings.test.ts` | GET returns defaults for an unconfigured recipe |
| A3 | integration | same | invalid stored config yields `enabled:false` and no partial values |
| A4 | integration | same | PUT with stale `ifMatchVersion` is 409; a good PUT bumps version and writes audit |
| A5 | isolation | `isolation.test.ts` | cross-tenant read |
| A6 | integration | same | disabled module gives `enabled:false` |
| A7 | unit | same | message templates with disallowed merge fields or links are rejected |

## 16. Acceptance
- SPEC-4-S1-03-A1 Every recipe has a typed, defaulted settings schema.
- A2 An unconfigured recipe is off and returns safe defaults.
- A3 Bad config disables the recipe instead of half-running it.
- A4 Settings changes are versioned, conflict-checked and audited.
- A5 A client reads only its own settings.
- A6 A recipe whose module is off does not run.
- A7 Templates cannot smuggle links or unknown merge fields.

## 17. Rollout and rollback
Migration adds two columns (safe), registry ships with the six existing keys first. Rollback: redeploy previous build; extra columns are ignored. No data lost.

## 18. Open questions
OPEN-QUESTIONS Q1, Q7 (cancel-on-disable signal to n8n), Q8 (reuse `automations` vs new table).
