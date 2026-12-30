# DFW remodeler lead pipeline (KOS-228)

Code: `tools/dfw_pipeline/` (stdlib Python, no installs). Branch `t3/dfw-lead-pipeline`. Never merged without Abdullah's yes.
**Status: offline only.** Built and tested on synthetic fixtures. No live Firecrawl, Treg, USAspending, SAM.gov or AI call has been made.

## Run it (all offline, network blocked in code)
```
cd tools
python3 -m dfw_pipeline dryrun                 # cities, estimated businesses, estimated Firecrawl credits
python3 -m dfw_pipeline run-fixtures --out /tmp/dfw   # full pipeline on SYNTHETIC fixtures
python3 -m unittest discover -s dfw_pipeline/tests -t .
```
`live` exists only to refuse. It needs `live.enabled=true` in config AND env `DFW_PIPELINE_LIVE_APPROVED` set to Abdullah's approval token, and the live wiring is not written yet.

## Flow
1. Discovery (`discovery.py`): per configured city, Firecrawl search queries plus Maps-style listing queries.
2. Dedupe (`normalize.py`): union-find on place ID, normalized domain, normalized name + address. `https://www.example.test` and `example.test/` become one lead. Aggregator domains (Yelp, Facebook, ...) are never an identity key.
3. Exclusion before enrichment (`filters.py`): FL and OK (state field, address, state name), AM-1 Roofing spellings (AM-1, AM 1, AM1, A.M. 1, AM-One, in name, domain, address), commercial-only, unrelated trades. Excluded leads are never scraped (tested).
4. Research (`analysis.py`): per business, from Firecrawl-scraped pages (home, services, about, contact) and listing review samples. Each fact carries source and date or says `unknown`. Speed to reply uses public review text only; no form is submitted and nobody is contacted. `HeuristicAnalyzer` is deterministic; a free OpenRouter model can replace it behind the same `analyze()` interface (not wired).
5. Gov (`gov.py`): USAspending and SAM.gov behind `GovLookup`. A failed or keyless lookup is recorded as `unavailable`, never guessed. Live classes are gated off and unwritten.
6. Owner email (`treg.py`): `FreeOnlyTreg` calls only routes whose name ends `:free` AND whose quote is confirmed free at $0. Anything else is refused, the call is never made, and the email is marked `unavailable`. Live Treg is unwritten.
7. Owner cells (`phones.py`): a number is kept only if its line names the owner and says cell/mobile/direct/personal, with no office/employee words. Employee, office and unclassified numbers are counted but never stored.
8. Score (`scoring.py`) and report (`report.py`): one `.md` and one `.json` per company in `reports/`, `index.json` summary. The report ends with the fit score. Final output guard re-applies the exclusions to every report.

## Budget (`budget.py`)
Only Firecrawl accounts `blitz` (cap 1,000) then `legend` (cap 1,000). `kynetic`, `josh`, `5454` and any other name raise `ForbiddenAccount`. Credits are reserved before each call; a call that would pass a cap raises `BudgetExceeded` and the run stops. Blitz is used first; legend only when blitz cannot cover the call. Live runs would persist spend in `budget.ledger_path`; fixture runs do not touch it.

## Fit score (provisional)
`fit = weighted mean of has-the-problem (0-10) and can-pay (0-10)`, plus `worth_a_call` when overall >= 5, problem >= 4 and pay >= 4. Target offer in config: $10K+ setup, $2K+/month. Unknown facts score 0 and lower the report's `confidence`. **All weights, signal points and thresholds are placeholders in `config.json` under `scoring`.** Replace them when Abdullah's Muse research lands; no code change needed.

## Estimates are not measured
`dryrun` uses config guesses (listings per query, dedupe and filter survival, pages per business, credit costs including a conservative 5 credits per Maps-style page). The first approved live run should measure them and update config. Default estimate: about 1,437 credits for 9 cities, inside the 2,000 total cap.

## Needs Abdullah's yes before any live use
- Enable live (`live.enabled`, approval env) and review the written live wiring plan.
- Which Treg routes are confirmed `:free`.
- SAM.gov free API key in env (name to be agreed). USAspending needs no key.
- Which free OpenRouter model, if any, replaces the heuristic analyzer.
- Real fit-score weights.
