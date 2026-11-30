# Audatex estimate intake (AA Auto Body, phase 2 piece)

Status 2026-11-30: built on a branch, behind a flag that is off. Nothing deployed, no live tenant changed, nothing sent.

## What Audatex/Qapter offers (research)

| Option | Status |
|---|---|
| EMS file export (CIECA 2.60, dBase files) to a watched folder, automatic or per job | Confirmed in AllData's Qapter export guide |
| Solera "Estimate Return" web-service API (CIECA BMS XML) | Confirmed to exist. Aimed at registered integrators; Solera issues credentials. Current availability to a small shop: **not confirmed** |
| Local BMS file export from Qapter | **Disputed.** Solera said in 2021 it does not support it; CIECA said it would be allowed. Current status **not confirmed** |
| Email or PDF of an estimate from Qapter | **Not confirmed.** Nothing documented found |
| Exact field names in a real AA export | **Not seen.** No parser is written against guessed fields |

Sources: AllData "Audatex Qapter Export"; Solera Estimate Return API guide (na.api.solera.com); Repairer Driven News, 2017-11-01 and 2021-05-17.

## What is built

- Normalized estimate shape: `crm/src/server/shop/estimates/schema.ts`. Customer, phone, vehicle, claim number, insurer or out-of-pocket, total in cents, status (quoted, approved, declined).
- `ingestEstimate`: creates or reuses the contact (matched by phone) and creates a job in Quoted (Won/Lost for approved/declined). Deduplicates on the estimate number, else the claim number (case and spaces ignored): the same estimate updates the same job. Stored on `deals.imported_source = 'estimate_intake'` and `external_id`.
- Signed webhook `POST /api/hooks/estimates/:tenantKey`, same HMAC scheme as the lead webhook but with its own secret.
- Manual fallback: `/dashboard/shop/quotes/new` ("Add estimate" on Quotes).
- Flag `ESTIMATE_INTAKE_ENABLED` (default false). Off, the route and screen answer as if they do not exist.
- Payment is `Insurance` or `Out-of-pocket`. "Cash" is refused.
- Sends nothing. Stage moves carry the `service-api` origin so quote follow-up and other outbound consumers skip them. A new job is created straight into its stage, which emits `deal.created` only, so follow-up does not start by itself. Wiring the 1 hour, day 1/3/7/14 follow-up to intake jobs is a separate step that needs Abdullah's yes.

## What is not done

- No parser for a real Audatex file. It waits on one real sample from Edwin.
- No watcher on Edwin's PC. The webhook is where it would post.
- No secret issued, no flag on, no tenant touched.

## Needed from Edwin

1. Is AA on Qapter, and does Edwin see **File Export** or an **Export EMS/BMS** setting? A screenshot of that screen.
2. One real exported estimate (EMS files or BMS XML), with customer details removed or with his OK to use it.
3. Whether AA has an Audatex/Solera account contact, in case a partner API is the better route.
4. Whether estimates are written on one PC or several.

## To turn on later (needs a yes)

1. Set `ESTIMATE_INTAKE_ENABLED=true` on the portal.
2. Issue the tenant's estimate secret with `issueEstimateWebhookSecret(tenantId)`.
3. Point the watcher or n8n flow at the webhook.
