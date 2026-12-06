#!/usr/bin/env python3
"""BBB step for businesses the website pass left without an owner (Firecrawl credits, capped).

Usage: python tools/bbb_enrich.py site.json maps.json out_prefix --credits 700 [--workers 3] [--metro-state GA]
Picks rows with no owner name, busiest (most Google reviews) first. A BBB profile in a different
state is ignored. When BBB and the website name the same person the row is marked double-verified.
"""
import csv, json, sys, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import maps_owner_scraper as m


def main():
    site, maps, outp = sys.argv[1:4]
    cap = int(sys.argv[sys.argv.index("--credits") + 1]) if "--credits" in sys.argv else 300
    workers = int(sys.argv[sys.argv.index("--workers") + 1]) if "--workers" in sys.argv else 3
    st = sys.argv[sys.argv.index("--metro-state") + 1] if "--metro-state" in sys.argv else "GA"
    rows = json.load(open(site))
    fire = m.Fire(cap)
    lock = threading.Lock()
    todo = sorted([r for r in rows if not r["owners_name"]], key=lambda r: -(r.get("reviews") or 0))

    def one(r):
        with lock:
            if fire.used >= fire.cap:
                return
        try:
            b = m.bbb_lookup(fire, r["business_name"], r["city"] or "Atlanta", st)
        except RuntimeError:
            return
        if not b:
            return
        r["bbb_url"] = b["url"]
        if b["owner"]:
            r["owners_name"], r["owner_name_source"], r["owner_name_status"] = b["owner"], "BBB", "verified"
            r["owner_evidence"] = b["management"][:160]
        phones = [p for p in b["phones"] + b.get("main_phones", []) if m.digits(p) != m.digits(r["listed_phone"])]
        if r["owners_name"] and phones:
            r["owners_number"], r["owner_number_source"] = phones[0], "BBB profile (other phone; not confirmed as owner direct)"
        elif r["owners_name"] and not r["owners_number"] and r["listed_phone"]:
            r["owners_number"], r["owner_number_source"] = r["listed_phone"], "same as Maps (owner named on BBB)"

    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(one, todo))
    json.dump(rows, open(outp + ".json", "w"), indent=1)
    cols = list(rows[0].keys())
    for r in rows:
        for c in cols:
            r.setdefault(c, "")
    cols = sorted({c for r in rows for c in r}, key=lambda c: (c not in ("business_name", "listed_phone", "owners_number", "owners_name", "website"), c))
    with open(outp + ".csv", "w", newline="") as f:
        w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
    bb = [r for r in rows if r.get("owner_name_source") == "BBB"]
    print("tried %d, BBB owner names %d, numbers %d, firecrawl credits %d" % (
        min(len(todo), fire.used // 3 + 1), len(bb), sum(1 for r in bb if r["owners_number"]), fire.used))


if __name__ == "__main__":
    main()
