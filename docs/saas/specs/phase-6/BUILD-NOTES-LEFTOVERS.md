# Phase 6 build notes (leftovers thread, 2026-12-17)

## Built

- SPEC-6-04-A7: the complaint test now checks scope `all`, a second contact that lists the address in
  its extra emails, the opt-out consent row for both, and that the other business is untouched.
- Settings > Email sending (`/dashboard/settings/email`, new Settings tab): the domains section of
  SPEC-6-01 section 10 and the health card of SPEC-6-06 section 10. Owners and Kynetic admins see it;
  staff and VAs see "Only the account owner can change email domains." Add domain, Check again and
  Save sender are plain form posts to the existing server functions (`createSendingDomain`,
  `refreshSendingDomain`, `saveSender`), with the provider wired at boot (the fake while
  PROVIDER_MODE=stub). Nothing on the page sends email.
- New read functions `listSendingDomains` and `getDeliverability` (SPEC-6-06 section 5).
- SPEC-6-01-A8 and SPEC-6-06-A8: `tests/e2e/email-domains.spec.ts` scans every state at 1280 and
  390 px on a test-only page `/dev/email-states` (404 unless COMPONENT_GALLERY=1, like
  `/dev/components`) and the real page for the owner and a VA.

## Departures from the spec

1. Every state is checked on the test-only state page, not by changing the real page's data and flags
   in the browser test. The page and the state page draw the same components.
2. With EMAIL_DOMAINS_ENABLED off (every environment today) the page still lists existing domains,
   read-only, under the module-off notice and a staff-only line. The spec's flag-off copy is used as
   written: "Email marketing is not on for your account. Ask Kynetic to turn it on."
3. `removeSendingDomain` (SPEC-6-01 section 5) is not built and the page has no Remove button. It
   calls Resend's delete, a provider write.
4. The admin read view on the client page and the admin all-tenants health table with Resume
   (SPEC-6-06 section 10) are not built in this pass.
5. The health card shows the marketing stream only. System email is never paused.

## Skipped: needs Abdullah

- SPEC-6-07-A9 and SPEC-6-08-A11 are tests on a real phone (install the app, field mode with no
  signal). They stay in TRACE-PENDING. Someone has to run them by hand; see BUILD-NOTES-T6-C.md.

## Questions for Abdullah

- Should the domain page offer Remove (it would delete the domain at Resend)?
- Is the flag-off wording right when the module is on but the platform switch is off, or should the
  client see something like "Email sending is not ready yet"?
