# Sample demo: Kangaroo Contractors (dry run, 2026-12-25)

Generated locally by `crm/scripts/demo-generator/sample-run.ts` on a throwaway test database. Nothing was sent and no business was contacted.

- Source scan: `Tools/problem-scan/out/dryrun.json` (kynetic-brain, branch `tools/problem-scan-item-23`). This is the 3-row hand-picked dry run, NOT a full DFW ranking: no full ranking or lead list exists on this server. "Rank 2, batch 1" is the rank inside that dry run and means nothing for the real DFW list.
- EFS Flooring & Remodeling (dry-run rank 1) was skipped on purpose (real DFW fit rank 224 of 283).
- Main problem P8 (Strong): mobile PageSpeed 48/100, largest content 5.5 s, from the passive run of 2026-12-24. Second problem P2 (Weak), mentioned only in the Loom script.
- Dollar estimate: "not confirmed" (no sourced basis).
- Brand pull: live public read of the homepage (colors from the site). The logo file is not committed here (public repo); the page shows a text logo.
- Current-site screenshot: PLACEHOLDER (the site served a bot-challenge page, no usable screenshot).
- Brand check: not_checked. Build: deterministic only. `claude -p` is not signed in on this server, so the claude -p steps were not exercised.
- Sample image panels are generated photo-style images labeled "Sample image".

Files: problem-card.json, custom-values.json, brief.md, estimate.json, outputs.json, loom-script.md, loom-checklist.md, share-desktop.png, share-mobile.png (390 px). The share token is not included.
