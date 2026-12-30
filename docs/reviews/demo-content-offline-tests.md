# Demo content offline tests (KOS-115, PR #457)

Date: 2026-12-30. Branch `t3/demo-content-offline-tests`, created from `origin/feature/demo-generator` (not `work`, which is stale and lacks this code). Only a test file and this doc changed. No application code, flags or defaults changed (`PROVIDER_MODE=stub`, `OUTBOUND_ENABLED=false` untouched).

## What was added

`crm/tests/unit/demo-content-offline.test.ts` (22 tests), synthetic data only (`Example Roofing`, `example-roofing.test`, fallback brand with no site read).

- Offline guard: `fetch`, `http`/`https` `request`/`get` and `net.connect`/`createConnection` throw `NETWORK BLOCKED`. A canary test proves the guard fires.
- `csv.ts`: quotes, doubled quotes, CRLF, BOM, blank lines, short rows, empty input.
- Synthetic CSV with one valid Example Roofing row and one malformed row: `cardsFromRankingCsv` + `planBatch` give one queued card, one skipped card with the reason "no provable main problem", and `buildBrief` gives one brief for Example Roofing.
- `brief.ts`: all 14 problems build a brief with banner, disclaimer, "do NOT build" second-problem line and the no-send check. Missing brand gives text logo, "Phone: not found", "none recorded", and "not confirmed" estimate; no testimonial text.
- `custom-values.ts`: Kynetic fallback colors, null rating and review count, empty photos and ads, owner first name only, schema rejects bad colors and non-positive or over-100 audit numbers, slugify.
- `estimate.ts`: missing audit input gives "Dollar estimate: not confirmed" with no figure; non-dollar problems never get a figure even with full audit data; exact disclaimer on every problem; P1 math checked ($46,000 audit case, $92,000 to $138,000 benchmark case) with sourced inputs; `labeledMoney`.
- `outputs.ts`: `checkOutputs` is empty for all 14 problems with and without audit data; disclaimer kept; P6 without review text shows only PLACEHOLDER cards; P5 without facts has no invented review count or rating; P8 screenshot placeholder; each guardrail in `checkOutputs` is shown to fire on a tampered output.

## Commands and results

```
cd crm && bun install --frozen-lockfile
npx vitest run tests/unit/demo-content-offline.test.ts
  -> Test Files 1 passed, Tests 22 passed
npx vitest run tests/unit/demo-content-offline.test.ts tests/unit/demo-generator-*.test.ts
  -> Test Files 6 passed, Tests 114 passed
npx tsc --noEmit -p .   (filtered to the new file)
  -> no errors in the new file
```

Not run: the full suite, `bun run verify`, integration tests (`tests/unit/demo-generator-*` was the related set).

## Defects and observations (no application code changed)

1. `cardsFromRankingCsv` defaults an invalid or missing `main_problem` to `P1` on the card and relies on `skipReason` to stop it. Anything that uses a card without checking `skipReason` would treat a malformed row as a P1 (speed to lead) demo. `planBatch` handles it correctly; direct callers must check `skipReason`. Low severity.
2. `parseCsv` does not report malformed rows itself (for example short rows are padded with empty strings). The "reported error" comes from the skip reason in `planBatch`, not the parser.
3. `checkOutputs` blocks bare dollar figures and "guarantee" wording, but does not look for invented testimonial or case-study wording. Current builders do not produce any (tested), so this is a gap in the guardrail, not a live bug.

## Unverified

- Claude-written outputs (`claude-runner.ts`) and the share/store paths are not covered here.
- Real network behavior in `brand-pull.ts` was not exercised (blocked on purpose).
