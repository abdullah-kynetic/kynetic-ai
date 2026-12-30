# Migration collision plan (KOS-95)

Written 2026-12-30 from read-only git reads. Base: `origin/main` at 7c9c531d (`origin/work` is stale, so the branch `t3/migration-collision-check` was cut from `origin/main`). Nothing here renames, edits, merges or deploys anything. Every proposal is for Abdullah to approve.

## Checker

`tools/migration-check/migration_check.py` compares what each ref adds under `crm/drizzle/` against the base. It runs only `git rev-parse`, `git diff --name-status`, `git ls-tree` and `git show <ref>:crm/drizzle/meta/_journal.json`, so it never fetches, merges or moves a ref. Tests: `python3 -m unittest discover -s tools/migration-check -v` (19 tests, synthetic local repos).

```
python3 tools/migration-check/migration_check.py feature/demo-generator feature/message-rules-flows
```

It exits 1 on a collision, duplicate prefix, SQL/journal mismatch, duplicate or removed journal entry, unparseable journal, or an edit to an existing migration. It exits 0 for `origin/main` alone. Same file with the same content on several stacked branches is reported as "shared", not a collision.

Existing quirks on main, reported as warnings only: 8 duplicate journal `idx` values and 4 places where `when` goes backwards. Drizzle's migrator does not use `idx`, so these are not blocking.

## Actual run

Refs: feature/command-center, feature/demo-generator, claude/project-thread-j2tuhw, claude/project-thread-tgquuy, feature/message-rules-flows, feature/problem-scan-free-checks, feature/rank-grid-gbp.

```
base origin/main: 163 migrations, 163 journal entries
  warning (existing on base): journal has 8 duplicate idx values (drizzle ignores idx; tag and when matter)
  warning (existing on base): journal 'when' is not increasing in 4 places

origin/feature/command-center adds: 1640_command_center.sql

origin/feature/demo-generator adds: 1630_demo_generator.sql

origin/claude/project-thread-j2tuhw adds: 1640_outreach_tracker.sql

origin/claude/project-thread-tgquuy adds: 1630_demo_generator.sql, 1640_problem_scan.sql, 1641_problem_scan_worker.sql

origin/feature/message-rules-flows adds: 1630_message_rules.sql

origin/feature/problem-scan-free-checks adds: 1630_demo_generator.sql, 1640_problem_scan.sql, 1641_problem_scan_worker.sql

origin/feature/rank-grid-gbp adds: 1660_rank_grid.sql

COLLISION 1630:
  1630_demo_generator.sql  (on origin/feature/demo-generator, origin/claude/project-thread-tgquuy, origin/feature/problem-scan-free-checks)
  1630_message_rules.sql  (on origin/feature/message-rules-flows)

COLLISION 1640:
  1640_command_center.sql  (on origin/feature/command-center)
  1640_outreach_tracker.sql  (on origin/claude/project-thread-j2tuhw)
  1640_problem_scan.sql  (on origin/claude/project-thread-tgquuy, origin/feature/problem-scan-free-checks)

warning: different migrations share journal 'when' 1799448002001 (1630_demo_generator, 1630_message_rules, 1640_command_center); after one merges, drizzle may skip the other

warning: different migrations share journal 'when' 1799448003001 (1640_outreach_tracker, 1640_problem_scan); after one merges, drizzle may skip the other

shared (same file, same content, stacked branches, not a collision): 1630_demo_generator.sql on origin/feature/demo-generator, origin/claude/project-thread-tgquuy, origin/feature/problem-scan-free-checks

shared (same file, same content, stacked branches, not a collision): 1640_problem_scan.sql on origin/claude/project-thread-tgquuy, origin/feature/problem-scan-free-checks

shared (same file, same content, stacked branches, not a collision): 1641_problem_scan_worker.sql on origin/claude/project-thread-tgquuy, origin/feature/problem-scan-free-checks

FAIL: 2 problem(s)
```

## Collisions

Branch to PR mapping comes from the migration names and `docs/reviews/portal-pr-review-packet.md`. The mapping for j2tuhw, tgquuy and rank-grid is inferred, not confirmed against the PRs.

| Number | Files | PRs |
|---|---|---|
| 1630 | `1630_demo_generator` (feature/demo-generator, also carried by the two problem-scan branches) vs `1630_message_rules` (feature/message-rules-flows) | #457 vs #466 |
| 1640 | `1640_command_center` vs `1640_outreach_tracker` vs `1640_problem_scan` | #454 vs #458 vs #462 (#464 carries #462's files) |

`1630_demo_generator`, `1640_problem_scan` and `1641_problem_scan_worker` appear on several branches because #462 and #464 are stacked on #457. That is not a collision.

A second hazard the plain number check does not show: the journal `when` values also collide. Drizzle applies a migration only if its `when` is newer than the latest applied one, so a later-merged migration with an equal or older `when` can be silently skipped.

| `when` | Used by |
|---|---|
| 1799448002001 | 1630_demo_generator, 1630_message_rules, 1640_command_center |
| 1799448003001 | 1640_outreach_tracker, 1640_problem_scan |
| 1799534400000 | 1660_rank_grid (newer than every other branch) |

So `rank-grid` merging early would make any later branch with a smaller `when` skip its migration.

## Proposed merge order and numbers

Principle: the stack goes first and keeps its numbers, then everything else is renumbered into free numbers above 1660, in merge order, with `when` strictly increasing. Three renames in total.

| Order | PR | Migration now | Proposed | Proposed `when` |
|---|---|---|---|---|
| 1 | #455 | none | none | none |
| 2 | #457 | 1630_demo_generator | keep | keep 1799448002001 |
| 3 | #462 | 1640_problem_scan, 1641_problem_scan_worker | keep (stacked on #457) | keep 1799448003001, 1799448004001 |
| 4 | #464 | none new | none | none |
| 5 | #454 | 1640_command_center | **1650_command_center** | 1799448005001 |
| 6 | rank-grid (PR not confirmed) | 1660_rank_grid | keep | keep 1799534400000 |
| 7 | #458 | 1640_outreach_tracker | **1670_outreach_tracker** | 1799534401000 |
| 8 | #466 | 1630_message_rules | **1680_message_rules** | 1799534402000 |

Notes:
- #458's body says 1630 but its file is 1640 (from the review packet), so fix the body text too.
- #466 is the one the packet recommends not approving yet, so it goes last and may move again.
- Whoever merges second in any pair must also rename the entry in `meta/_journal.json` (tag and `when`). Do it in the PR branch, never by editing a migration already on main.
- If any of these migrations was already applied to a dev or staging database, renaming the tag is safe for drizzle (it matches on hash and `when`), but check that database before changing `when`. Not confirmed, I could not look at any database.
- After each merge, rerun the checker with the remaining branches; it should report no collisions before the next merge.
- No existing migration on main is renamed or edited by this plan.

## CI

Adding the checker to CI would need a change under `.github/workflows/`. `tools-ci.yml` runs `python -I -m unittest discover -s . -p 'test_*.py'` from `tools/`, but unittest discovery only recurses into directories that are importable packages, and `migration-check` has a hyphen and no `__init__.py`, so these tests are not picked up today. Wiring them in means either a new step in `tools-ci.yml` or a rename. Running the checker against open PR branches would also need `fetch-depth: 0` in checkout. This branch changes no workflow file.
