# Phase 4 open questions (S4)

None of these blocks drafting. Each blocks approval of the named spec. Recommendation is mine.

| Q | Spec | Question | Recommendation |
|---|---|---|---|
| Q1 | all | Migration numbers: five threads write specs against "next free after 1099". Who reserves ranges? | Reserve at build time in order of merge; no numbers in specs |
| Q2 | S1-01, 4-10 | May the owner admin key call `send`? | No. Client token only, so every send is attributable to one client |
| Q3 | S1-01 | Name of the autonomy flag from the Phase 1 spec that gates automation sends | Align with S1 thread output |
| Q4 | S1-01 | Add a reconciliation job comparing provider message ids to `messages` to close the crash-after-send window? | Yes, as a known issue first |
| Q5 | S1-02 | Final Stage 1 event catalog | Start with the list in the spec; add per recipe |
| Q6 | S1-02 | Need env `N8N_HOOK_ENABLED` or is the per-tenant URL enough? | Per-tenant URL is enough; skip the flag |
| Q7 | S1-03 | How does n8n learn a recipe was switched off mid-run? | `recipe.settings_changed` event plus check at each send via the gate decision |
| Q8 | S1-03 | Reuse `automations` table or a new `recipe_settings` table? | Reuse (one source of truth) |
| Q9 | S1-04 | Stale n8n run timeout | 15 minutes |
| Q10 | S1-04 | Does O-1 own the `source` and `external_ref` columns? | Yes, to avoid two migrations |
| Q11 | COMPOSIO | Who owns the Composio account and API key, and is a project key or user key used? | Abdullah creates it; key goes only in env |
| Q12 | COMPOSIO | Pricing at our volume and Composio's data terms (needed for counsel) | Read before the build thread; [K] today |
| Q13 | COMPOSIO | Are calendar events with attendees class `send`? | Yes unless invites can be suppressed |
| Q14 | COMPOSIO | Default tool calls per client per day | 500 |
| Q15 | 4-07, 4-09 | Who picks the model per recipe and runs the eval? | Abdullah approves; eval report decides |
| Q16 | 4-07 | AI disclosure wording in AI-written messages | Counsel (DN-09) |
| Q17 | 4-07 | Build a native tool-calling adapter later? | Only if the JSON protocol proves unreliable |
| Q18 | 4-08 | Money amount that always needs approval | Every invoice and any quote; no threshold in v1 |
| Q19 | 4-08 | Who approves for a one-person client? | The owner; Kynetic staff may not approve a client's money action |
| Q20 | 4-08 | Approval expiry | 72 hours |
| Q21 | 4-09 | Pass threshold per risk class | 0.85 general, 1.00 on compliance-trap cases |
