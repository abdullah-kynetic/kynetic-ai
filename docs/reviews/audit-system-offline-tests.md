# Audit system offline tests (KOS-139)

Date: 2026-12-30. Branch: `t3/audit-system-offline-tests`, created from `origin/dev/audit-system` (`e3e96856`). Only tests and this doc changed. No application code, flags, migrations or workflows were touched. `audit/scripts/live_probe.py` was never run or imported.

## What was added

All in `audit/tests/`, standard-library `unittest` style (also run by pytest):

| File | Covers |
|---|---|
| `offline_guard.py` | Base class. Replaces `socket.connect`, `create_connection`, `getaddrinfo`, `urllib.request.urlopen`, `subprocess.run/Popen` with a function that raises, so an unmocked call fails the test. Also fails if `audit.scripts.live_probe` is imported. |
| `test_offline_guard.py` | Proves the guard blocks network and subprocess use. |
| `test_offline_scoring.py` | `audit/scoring.py`: severity buckets, confidence, effort, cap at 100, ordering, not-indexable evidence, findings padding. |
| `test_offline_seo.py` | `audit/checks/seo.py`: parsing, noindex, blocked-page markers, malformed HTML. |
| `test_offline_pagespeed.py` | `audit/checks/pagespeed.py`: URL building, no key, retries (429/5xx, missing performance), missing categories, key redaction, bad bodies. |
| `test_offline_full.py` | `audit/checks/full.py` gating, plus `service.collect_checks` with every provider faked: geogrid and Unlighthouse run only in `full`, no provider call when HTML is supplied, PageSpeed skipped without a key, PhantomReach stays skipped unless authorized. |
| `test_offline_pdf.py` | `audit/pdf/teaser.py` and `audit/pdf/render.py` with a fake Playwright (no browser launched), plus a synthetic missing-categories business through to an HTML report. |

Tests named `*_current_behavior` pin down what the code does today where that looks like a defect; update them on purpose if the code is fixed.

## Commands and results

```
python3 -m pytest audit/tests/test_offline_*.py -q
  57 passed in 0.14s
python3 -m unittest discover -s audit/tests -t . -p 'test_offline_*.py'
  Ran 57 tests ... OK
python3 -m pytest audit/tests -q          # new plus the 30 existing tests
  1 failed, 86 passed in 1.17s
```

The one failure is existing, not new: `audit/tests/test_http.py::HttpContractTests::test_auth_and_pdf_contract` (see D1).

## Example requirement: missing PageSpeed categories and HTML in the business name

`MissingCategoriesEndToEndTests.test_missing_pagespeed_categories_to_escaped_report` builds a synthetic PageSpeed response with a null performance score and only two of four categories. After the documented retry, `fetch_pagespeed` returns `ok` with `performance_score: None` and `category_status` marking the missing categories `couldnt_check`. A missing non-performance category on its own returns `couldnt_check` with reason `missing <name> score`. A business named `<script>alert("x")</script> & <b>Roofing</b>` is escaped by `render_html` (`&lt;script&gt;...`), and the same HTML is passed to a fake browser by `render_pdf`. The "documented" behaviour is the code plus the existing fixtures and tests; `audit/DEPLOY.md` only says unavailable checks report `couldnt_check`.

## Defects and observations (not fixed, by instruction)

- **D1 (existing test fails here):** `test_http.py::test_auth_and_pdf_contract` needs Playwright, which is not installed here. `render_pdf` raises ImportError, `handle_request` swallows it and returns `pdf_url: None`, and the test calls `.split` on None. Environment gap, but the test is not offline.
- **D2:** `fetch_pagespeed` raises `AttributeError` when the API returns valid JSON that is not an object (for example `[]`). `service._safe_check` contains it in production.
- **D3:** PageSpeed results never affect `score()`, and `section_scores.automated` is always 0 even when checks add evidence.
- **D4:** `_severity` is substring based. "rarely" is always worst-case severity, whatever the question means.
- **D5 (seo.py):** a later `<meta name="robots">` overwrites an earlier `noindex`; `googlebot` noindex is not detected; "captcha", "unusual traffic" or "access denied" in normal page copy marks the page `couldnt_check`; JSON-LD text counts toward `has_contact_signal`.
- **D6:** `run_operator_only` puts the skip reason inside `data` instead of the `reason` field, and its failure path drops the error text.
- **D7:** `render_html` escapes names and findings but not `score`. It is typed `int`, so it is safe only while callers keep that type.
- **D8:** `collect_checks` fetches live when no HTML is passed, so only the `html` argument keeps a run offline. `_safe_check` also catches any exception, so a blocked call inside a provider would show as `couldnt_check` instead of failing; the guard is therefore tested directly.

## How this branch differs from current main

`origin/main` (`7c9c531d`) has no `audit/` directory at all: no engine, tests or Modal app. The audit work on main lives in the portal (`crm/`, for example `crm/drizzle/1410_public_audit.sql` and `crm/src/server/agency/audit-*.ts`), a different system. So the tested engine exists only on `dev/audit-system`; it has not been merged into main or replaced there. Not confirmed: whether the Modal app is deployed (no live lookup made).

## Not verified

No live provider, Modal, OpenRouter, Google or real browser was contacted. Real Chromium PDF output was not produced; the PDF path uses a fake Playwright. Maps, geocode, ai_mentions, Unlighthouse parsing and geogrid were only touched through gating tests.
