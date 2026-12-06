#!/usr/bin/env python3
"""Free JavaScript pass: re-read websites that have no owner name yet, using a real headless browser
(Playwright/Chromium) so JS-built sites render. Own-website pages only; no paid APIs, no BBB, no Maps.

Input: the enriched CSV (needs business_name, listed_phone, website, owners_name columns).
Only rows with a website and an empty owners_name are read.
Output: OUT_PREFIX.csv / .json with only the NEW finds (owner name, evidence, number).
Setup (once): pip install playwright && playwright install chromium
Usage: python tools/site_js_pass.py enriched.csv out_prefix [--workers 3] [--limit N]
"""
import csv, json, os, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import maps_owner_scraper as m
import site_owner_pass as sop

_pw = _browser = _ctx = None


def js_fetch(url, timeout=15):
    """Drop-in replacement for m.fetch that renders the page first."""
    global _pw, _browser, _ctx
    try:
        if _ctx is None:
            from playwright.sync_api import sync_playwright
            _pw = sync_playwright().start()
            _browser = _pw.chromium.launch(headless=True, args=["--no-sandbox"],
                                           executable_path=os.environ.get("PW_CHROMIUM") or None)
            _ctx = _browser.new_context(user_agent=m.UA, ignore_https_errors=True)
            _ctx.route("**/*", lambda r: r.abort() if r.request.resource_type in ("image", "media", "font") else r.continue_())
        pg = _ctx.new_page()
        try:
            resp = pg.goto(url, timeout=timeout * 1000, wait_until="domcontentloaded")
            if resp is None or resp.status >= 400:
                return ""
            try:
                pg.wait_for_load_state("networkidle", timeout=4000)
            except Exception:
                pass
            return pg.content()[:600000]
        finally:
            pg.close()
    except Exception:
        return ""


def work(row):
    m.fetch = js_fetch  # website_lookup calls m.fetch via module globals
    place = {"title": row["business_name"], "phone": row.get("listed_phone", ""), "website": row["website"],
             "city": row.get("city", ""), "state": row.get("state", ""), "categoryName": row.get("category", ""),
             "reviewsCount": row.get("reviews") or 0, "placeId": row.get("place_id", "")}
    return sop.one(place)


def main():
    src, outp = sys.argv[1], sys.argv[2]
    workers = int(sys.argv[sys.argv.index("--workers") + 1]) if "--workers" in sys.argv else 3
    limit = int(sys.argv[sys.argv.index("--limit") + 1]) if "--limit" in sys.argv else 0
    todo = [r for r in csv.DictReader(open(src)) if r.get("website") and not (r.get("owners_name") or "").strip()]
    if limit:
        todo = todo[:limit]
    print("sites to render: %d" % len(todo), flush=True)
    found = []
    with ProcessPoolExecutor(workers) as ex:
        for i, res in enumerate(ex.map(work, todo, chunksize=1), 1):
            if res.get("owners_name"):
                found.append(res)
            if i % 20 == 0:
                print("%d/%d done, %d owner names" % (i, len(todo), len(found)), flush=True)
    json.dump(found, open(outp + ".json", "w"), indent=1)
    if found:
        with open(outp + ".csv", "w", newline="") as f:
            w = csv.DictWriter(f, list(found[0].keys())); w.writeheader(); w.writerows(found)
    print("DONE: %d sites rendered, %d new owner names, %d with number" % (
        len(todo), len(found), sum(1 for r in found if r["owners_number"])))


if __name__ == "__main__":
    main()
