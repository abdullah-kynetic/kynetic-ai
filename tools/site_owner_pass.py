#!/usr/bin/env python3
"""Free step: read each business's own website for an owner name and phone (no paid APIs).

Input: a Maps results json (list of places). Output: CSV + json with owner name, evidence quote,
and a number. If an owner is named and the site shows no other number, the Maps number is used
and labeled "same as Maps" (owners often answer the main line).
Usage: python tools/site_owner_pass.py maps.json out_prefix [--workers 8]
"""
import csv, json, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import maps_owner_scraper as m


def one(p):
    listed = (m.phones_in(p.get("phone") or "") or [""])[0]
    row = {"business_name": p.get("title", ""), "listed_phone": listed, "owners_number": "", "owners_name": "",
           "website": p.get("website") or "", "city": p.get("city") or "", "state": p.get("state") or "",
           "category": p.get("categoryName", ""), "reviews": p.get("reviewsCount") or 0,
           "owner_name_status": "", "owner_name_source": "", "owner_number_source": "", "owner_evidence": "",
           "other_phones": "", "place_id": p.get("placeId", "")}
    if not row["website"]:
        return row
    w = m.website_lookup(row["website"], m.digits(listed), row["business_name"])
    if w["owner"]:
        row["owners_name"], row["owner_name_source"], row["owner_name_status"] = w["owner"], "website", "verified"
        row["owner_evidence"] = w["owner_quote"][:160]
    extra = [x for x in w["phones"] if m.digits(x) != m.digits(listed)]
    row["other_phones"] = "; ".join(extra[:3])
    if row["owners_name"]:
        if extra:
            row["owners_number"], row["owner_number_source"] = extra[0], "website (differs from Maps; not confirmed as owner direct)"
        elif listed:
            row["owners_number"], row["owner_number_source"] = listed, "same as Maps (owner named on website)"
    return m.clean(row)


def main():
    src, outp = sys.argv[1], sys.argv[2]
    workers = int(sys.argv[sys.argv.index("--workers") + 1]) if "--workers" in sys.argv else 8
    places = [p for p in json.load(open(src)) if m.keep_place(p, 10**9)[0]]
    with ThreadPoolExecutor(workers) as ex:
        rows = list(ex.map(one, places))
    json.dump(rows, open(outp + ".json", "w"), indent=1)
    cols = list(rows[0].keys())
    with open(outp + ".csv", "w", newline="") as f:
        w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
    print("businesses %d, with website %d, owner names %d, owner numbers %d" % (
        len(rows), sum(1 for r in rows if r["website"]), sum(1 for r in rows if r["owners_name"]),
        sum(1 for r in rows if r["owners_number"])))


if __name__ == "__main__":
    main()
