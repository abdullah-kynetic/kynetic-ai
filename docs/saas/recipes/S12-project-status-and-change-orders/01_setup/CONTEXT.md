# Setup for one client

## Inputs
- Client intake: job stages they use, which ones customers ask about, how change orders are agreed today.
- Reference: `../../_shared/guardrails.md`, `../../_shared/portal-contract.md`, `../../../REMODELERS-NICHE-SPEC.md` section 4.

## Process
1. Before any client: get a send module and a registry key for this recipe through their own spec (open question 1). Until then stop here.
2. Set the residential and commercial job stages in the portal pipeline.
3. Pick the stages that send an update and write one short template per stage with the owner. Plain text, merge fields only, no link, no price, no date the owner has not confirmed.
4. Issue a per-client service token with `settings:read`, `messages:send`, `runs:write` and `approvals:write` only. The token value goes into n8n credentials by Abdullah, never into this repo.
5. Build the shared n8n workflow from this SOP, only after Abdullah's yes, with no provider keys in it.

## Outputs
Stages, templates and token scopes set; an n8n workflow saved inactive. Nothing sent.

## Human check
The owner approves every template. Abdullah approves the workflow build and, later, its activation and the per-client go-live.
