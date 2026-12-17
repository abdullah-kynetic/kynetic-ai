# Guardrails every recipe follows

Factory file. Stable across clients and runs. Sources: `CLAUDE.md`, `../../REMODELERS-NICHE-SPEC.md` section 6, `../../PHASE-4-WORKFLOWS-AGENTS.md` Stage 1, `../../NICHE-SYSTEMS-SPEC.md` sales guardrails.

## Never
- No AI-placed cold calls, no cold texts at scale, no ringless voicemail. A recipe only contacts a client's own leads and customers who asked to hear from the business or are in an open job with it.
- No sends around the portal. Every text, email and call goes through the outbound gate (`checkOutbound`): kill switch, pauses, caps, consent, DNC, quiet hours.
- No provider keys in n8n (Twilio, Resend, Stripe, processors). n8n calls portal endpoints with a per-client token and nothing else.
- n8n never writes client data straight to the database. It reads and writes through the service API.
- No star filtering, no pre-survey, no routing of unhappy customers away from the review link. Every customer gets the same request.
- No invented reviews, jobs, photos, testimonials, leads or results, in a message or in a demo.
- No message may promise a price, a date or a result the owner has not approved.
- Never touch Nora, Emily, the live Alex agent or the Kynetic Restoration (Demo) records.
- No Florida or Oklahoma owners in Kynetic's own outreach. No HIPAA work.

## Always
- `OUTBOUND_ENABLED=false` and `PROVIDER_MODE=stub` stay as they are until Abdullah says otherwise. Under those values every recipe runs as a dry run.
- A quote, bid, change order or any money or legal text needs the owner's approval before it goes out (SPEC-4-08). A model may draft; it never sends.
- A change order is signed by the customer before work on it is billed.
- Message templates hold plain text and allow-listed merge fields only, no links (`templateProblem` in `crm/src/server/automations/recipe-registry.ts`).
- A reply, an opt-out, a booking, or the deal being won or lost stops any follow-up still waiting.
- Every run is recorded in the portal Runs viewer with its recipe, settings version and gate decisions.

## Needs Abdullah's named yes
Turning a recipe on for a real client, any production deploy, any n8n workflow write or activation, any change to Retell, ElevenLabs or Alex, switching `OUTBOUND_ENABLED` or `PROVIDER_MODE`, and any secret.
