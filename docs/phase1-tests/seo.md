# Full SEO (`seo`)

Job: per-client SEO checklist, tracked keywords, stub rank and citation checks, and a monthly report built from rows. Sends nothing. Spec: `docs/saas/specs/seo/SPEC-SEO-full-seo.md`. Flag `SEO_ENABLED` (off). No AI step: the report is plain code over rows.

| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| seo-R1 | Module gate | Module off: every read and write answers MODULE_DISABLED; records survive off and on (A1) | Catalog row seeded and visible on the pricing screen (A15) | exists: `tests/integration/seo.test.ts`; good: `tests/unit/seo.test.ts` |
| seo-R2 | Checklist is created once | 14 template items, a second call adds none and keeps edits (A2) | Five categories, ids unique | exists: `tests/integration/seo.test.ts`; good: `tests/unit/seo.test.ts` |
| seo-R3 | Status changes are honest | `done` stamps `done_at`, other statuses clear it, unknown id is NOT_FOUND, change audited (A3) | Audit row names who changed it | exists: `tests/integration/seo.test.ts` |
| seo-R4 | Keyword limits | Unique per tenant ignoring case, at most 25 active, removal keeps old snapshots (A4) | Clear error text at the cap | exists: `tests/integration/seo.test.ts` |
| seo-R5 | Checks obey the flag | `SEO_ENABLED` off: `runSeoChecks` refuses and writes no row (A5) | Message names the flag | exists: `tests/integration/seo.test.ts` |
| seo-R6 | Checks are idempotent and stub-only | One snapshot per active keyword, one citation per directory, a second run the same day adds none (A6); stub is deterministic and live mode fails closed (A7) | Stub values stay inside their ranges | exists: `tests/integration/seo.test.ts`, `tests/unit/seo.test.ts` |
| seo-R7 | Report is computed from rows | Summary comes only from rows and starts as a draft; regenerating replaces a draft, never a reviewed report (A8, A9) | Rank movement shown per keyword | exists: `tests/integration/seo.test.ts` |
| seo-R8 | Roles | Owners and staff cannot write; only an admin reviews a report (A10) | Read-only owner view matches | exists: `tests/integration/seo.test.ts` |
| seo-R9 | Tenant isolation | Tenant B sees none of tenant A's rows in any of the five tables (A11) | Data viewer lists them hidden | exists: `tests/integration/seo.test.ts` |
| seo-R10 | Sends nothing | No import from messaging or outbound code, and a full cycle leaves outbound tables empty (A12) | Flag registered default false (A13); MCP tool has the scope (A14) | exists: `tests/integration/seo.test.ts`, `tests/unit/seo.test.ts` |
