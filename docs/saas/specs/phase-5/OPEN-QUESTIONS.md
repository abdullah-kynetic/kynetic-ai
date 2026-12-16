# Phase 5 open questions

Raised by thread S5 on 2026-12-16. None of these was answered in `DECISIONS-NEEDED.md` at the time of writing, so each carries a recommendation. "Blocks" says what cannot proceed; nothing here blocks writing the specs. The docs thread decides which become DN ids.

| Id | Spec | Question | Recommendation | Blocks |
|---|---|---|---|---|
| OQ-5-01 | 5-01 | Offer a resize script with the embed snippet, or iframe only? | iframe only by default, script optional | nothing |
| OQ-5-02 | 5-01 | Turn the bot challenge on by default? | No, off; per-form opt in | nothing |
| OQ-5-03 | 5-02 | Counsel review of default SMS, email and phone consent wording (DN-09, KI-002) | Send the drafts to counsel after Phase 1 design as already decided | first live form on a real client tenant |
| OQ-5-04 | 5-02, 5-04 | Does `outbound/gate.ts` separate marketing from service messages? Does a post-job survey text need marketing-grade consent? | Add a message category to the gate before Phase 6; treat surveys as needing SMS consent until counsel says otherwise | real survey sends, Phase 6 broadcasts |
| OQ-5-05 | 5-02 | Consent evidence retention (proposed 5 years after last message) and treatment on delete-on-request | Keep a minimal hashed evidence row; counsel to confirm | nothing until real data |
| OQ-5-06 | 5-02 | Must each client's consent wording match its own Twilio A2P campaign sample (DN-04)? | Yes; wording review is part of campaign registration | per-client go-live |
| OQ-5-07 | 5-03 | Does `deals` have a lead-source-detail column, or is attribution kept in activities only? | Build thread checks the schema; either works | nothing |
| OQ-5-08 | 5-03 | Per-tenant daily form submission cap default 500 | Accept | nothing |
| OQ-5-09 | 5-03 | Separate Postgres role for public routes (a VPS change needing a yes) or `kynetic_app` plus SECURITY DEFINER functions? | Functions only for v1, no server change | migration text of 1222 |
| OQ-5-10 | 5-04 | Show the Google review button to every survey respondent regardless of score | Yes (no star filtering) | nothing |
| OQ-5-11 | 5-06 | Malware scanning: ClamAV daemon (server change, needs a yes) or images only on real tenants for now | Images only until a client needs PDFs | PDF upload on real tenants |
| OQ-5-12 | 5-06 | Strip EXIF GPS from uploaded images | Yes, choose an image library in the build thread | nothing (staff warned meanwhile) |
| OQ-5-13 | 5-06 | Default retention of uploaded files 90 days | Accept | nothing |
| OQ-5-14 | 5-05 | CDN cache purge adapter, or rely on a 300 s TTL | TTL only for v1 | nothing |
| OQ-5-15 | 5-05 | Contractor licence number display rules by state | Footer field plus a warning; client or counsel confirms | nothing |
| OQ-5-16 | 5-05 | Page path `/p/:tenantSlug/:pageSlug` with `noindex` default until Phase 7 custom domains | Accept | nothing |
| OQ-5-17 | 5-07 | May Terms or sales claim "ADA compliant" or "accessible"? | No such claim without counsel | marketing copy |
| OQ-5-18 | 5-07 | Page weight budgets 300 / 120 / 80 KB and 45 KB script | Accept | nothing |
| OQ-5-19 | 5-07 | Who does the manual screen-reader pass each template release | Abdullah or a paid tester, once per release | the "verified" label |

## Contradictions with DECISIONS-NEEDED.md

None found. Checks made: DN-04 (per-client Twilio campaign) is reflected in OQ-5-06; DN-10 (custom domains in Phase 7) is respected by SPEC-5-05; DN-13 (AI contacts only a client's own consenting leads) is respected by the consent rules; DN-20 and DN-23 (client-safe runs, masked partner views) are applied in SPEC-5-01, -03 and -04; DN-05 (unsubscribe and suppression) is untouched here.
