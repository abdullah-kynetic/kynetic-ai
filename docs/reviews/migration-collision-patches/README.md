# Migration renumbering patches (KOS-235)

Prepared 2026-12-30 from read-only git reads. Nothing is merged, deployed or pushed to a PR branch. Each patch is one commit on top of the recorded PR head: a pure `git mv` of the migration SQL plus a change to that migration's own journal entry (`idx`, `when`, `tag`). SQL content is unchanged (sha256 verified).

Checked against `origin/main` at `328852bb73a5cda234b4ac460122435a7b9501b4` (163 migrations, 163 journal entries, highest number 1620).

## Mapping

| PR | Head SHA checked | Before | After | Journal idx / when |
|---|---|---|---|---|
| #454 | ab3d5d7771f4703d3304fa8adff7c2ab7ecf010c | 1640_command_center | **1670_command_center** | 158 -> 163 / 1799448002001 -> 1799534401000 |
| #458 | 56c5cf8769e16486619399ab46609b08059d063c | 1640_outreach_tracker | **1680_outreach_tracker** | 159 -> 164 / 1799448003001 -> 1799534402000 |
| #466 | c3892e7695aea5eed16810bec55c6183cc5030d8 | 1630_message_rules | **1690_message_rules** | 158 -> 165 / 1799448002001 -> 1799534403000 |
| #457 | c8cdd2c203abf6fab59c036dda0518b65650a3b3 | 1630_demo_generator | unchanged | no patch |
| #462 | f7156f860036a1cffc29ec4afc7a9c9ad93c8f4d | 1630_demo_generator (stacked from #457), 1640_problem_scan, 1641_problem_scan_worker | unchanged | no patch |

Why these numbers: #457 stays at 1630 and #462 at 1640/1641 as asked. Other open PRs use 1630 (#467), 1650 (#459, so 1650 is not used) and 1660 (#465). 1670, 1680 and 1690 are unused on main and on every open PR head and remote branch checked. New `when` values are above #465's 1799534400000 (the newest on any branch), so drizzle will not skip them whichever merges first, and they increase in the order 454, 458, 466. New `idx` values (163-165) sit above any idx the stack and #459/#465 could take; drizzle ignores `idx` anyway.

Patch files: `pr-454-1670_command_center.patch`, `pr-458-1680_outreach_tracker.patch`, `pr-466-1690_message_rules.patch`. Apply with `git apply` (or `git am`) on the PR branch; a human pushes, not this task.

## Checks run (offline)

1. `git apply --check` of each patch in a fresh detached worktree at the recorded PR head: OK for #454, #458 and #466. A real apply then showed exactly the rename plus a journal change.
2. Renamed SQL has identical sha256 to the original: #454 664cc5c40ad55857, #458 99fbb7fc4fa2fad8, #466 8325c83cf7eab515 (first 16 hex chars).
3. Checker (`tools/migration-check/migration_check.py` from `origin/t3/migration-collision-check`, not on main) with base main and heads #457, #462, #459, #465 plus the three patched commits: `OK: no collisions or journal problems`, exit 0 (`checker-output-in-scope.txt`).

## Findings outside the five PRs (not changed)

- **#467** adds `1630_lead_sites` and collides with #457/#462's 1630. Not in scope. Suggested number 1700 (unused), `when` above 1799534403000. Including it in the checker gives `COLLISION 1630` (`checker-output-with-pr467.txt`).
- **#459** (1650_catalog_playbook_alignment) has the same journal `when` 1799448002001 as #457's migration. After one merges, drizzle could skip the other. Not in scope; whoever merges second should bump `when`.
- #464 carries #462's migration files unchanged and needs no patch.
- #277 has no merge base with main and could not be compared.
- #454, #458, #466 PR bodies should be updated to the new numbers (#458's body says 1630 but its file was 1640).

## Before applying

Any database (dev, staging, prod) that already applied one of these migrations must be checked first. Drizzle records applied migrations by hash and `when`; a renamed tag is harmless, but changing `when` below a database's latest applied value would skip the migration and a database that already ran the old one could run it twice if its SQL is not idempotent. No database was inspected here (not confirmed).
