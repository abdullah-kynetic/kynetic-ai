# Demo portal offline tests (KOS-110)

Branch `t3/demo-portal-offline-tests`, created from `origin/claude/project-thread-nrnncd` (`origin/work` is stale). PR #461 stays do-not-merge. Only tests and this note were added; no application code or design changed.

## Commands

```
cd demo-portal
npm ci
npm run check     # tsc --noEmit, oxlint --deny-warnings, vitest run, vite build
npx vitest run    # again after the build so the dist/ check runs
```

## Results (2026-12-30)

- `npm run check`: typecheck clean, lint clean, build succeeds.
- Before this work: 3 files, 82 tests passed.
- After: 6 files, 154 passed, 1 skipped when `dist/` is absent (it runs after a local build: 155 passed).
- The `ai_daily_cap` failure did not occur (it belongs to `crm/`, which was not run).
- jsdom prints "Not implemented: scrollTo" noise from existing tests; harmless.

## What the new tests cover

| File | Covers |
|---|---|
| `tests/offline-core.test.ts` | `schema.ts`, `html.ts`, `data.ts`, `site.ts`, `builder.ts`: parsing, escaping, `money()` est. marker, base64, gap calculator, builder links, no third-party scripts |
| `tests/offline-modules.test.ts` | All 10 core modules plus `full_seo` for Example Kitchen Co and both bundled samples; hostile-name escaping per module and on every demo screen; lead form stub behavior |
| `tests/offline-indexing.test.ts` | `robots.txt`, `_headers`, `_redirects`, `index.html` meta, `public/` file list, built `dist/` copies; no fetch/XHR/beacon/mailto/form action in source; every submit handler prevents default |
| `tests/helpers/no-network.ts` | Traps `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` in the new tests; any attempt fails the test |

Example data: synthetic `Example Kitchen Co` (555 phone, `is_sample: true`) renders with the "Sample prospect" banner, the sample note and "Sample business, not real" footer. A name such as `<script>..</script><u id="pwn">` is shown as escaped text on every screen.

## Defects found

None in application code. Observations, not fixed:

1. The public site contact form uses an inline `onsubmit` attribute, so it cannot be covered by a listener test; the test checks the string instead. If a strict CSP is ever added, this needs refactoring.
2. Not verified here: real browser rendering, the Cloudflare Pages deploy and the headers actually served (`_headers` is checked as a file only, because the container cannot reach pages.dev).
