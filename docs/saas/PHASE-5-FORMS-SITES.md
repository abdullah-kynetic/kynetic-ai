# Phase 5: Forms, surveys, simple sites

Goal: public forms and surveys that feed the same intake path as every other lead, plus simple landing pages. Estimate 4 to 6 weeks [proposal]. Funnels with A/B tests and a full site builder are out of scope unless Abdullah asks; the niches need a good lead form and a booking page more than a page builder.

Entry: Phase 4 exit (form submit is a workflow trigger).

## Specs

| Spec id | Module | Summary |
|---|---|---|
| SPEC-5-01 | Form builder | Fields (text, phone, email, select, file, consent checkbox), conditional logic, spam defense (honeypot, rate limit by IP rule like `LEAD_WEBHOOK_IP_RULE`, optional challenge), hosted page and embeddable snippet |
| SPEC-5-02 | Consent capture | Every form that can lead to a text stores the exact consent wording shown, timestamp, IP, page URL in the consent store (`consent/`); wording versions are immutable |
| SPEC-5-03 | Submission pipeline | Submission is a signed internal webhook into flow A1 so there is one intake path; attribution (UTM, referrer) stored |
| SPEC-5-04 | Surveys | Short surveys after jobs; results tied to the contact and to reports; no star-gating of review requests |
| SPEC-5-05 | Landing pages | Template-based pages with blocks (hero, proof, form, booking); published on a tenant path or custom domain (Phase 7); assets in R2 under the tenant key prefix |
| SPEC-5-06 | File uploads | Size and type limits, malware scan decision, storage in R2, signed download links, retention |
| SPEC-5-07 | Accessibility and performance | WCAG 2.2 AA; page weight budget; no third-party scripts by default |

## Acceptance (examples)

| Id | Acceptance | Level |
|---|---|---|
| SPEC-5-02-A1 | A form without the consent box ticked creates a lead with no text consent | integration |
| SPEC-5-03-A1 | A submission produces the same rows and event as a signed intake webhook | flow |
| SPEC-5-01-A1 | 200 submissions from one IP in a minute are throttled | integration |
| SPEC-5-06-A1 | An upload over the limit or of a blocked type is refused, no object stored | integration |
| SPEC-5-05-A1 | A page for tenant A cannot reference tenant B assets | isolation |

## Failure modes

Bot floods; form posted twice (double click); consent text edited after submissions exist (version, never mutate); upload interrupted; page published with a broken form.

## Exit gate

A public form on a test tenant creates a lead, attributed and consented, that triggers a workflow, with all guards passing.
