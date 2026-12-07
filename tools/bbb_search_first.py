#!/usr/bin/env python3
"""BBB-first owner discovery (Atlanta metro only): search BBB profiles through Firecrawl, keep profiles that list a
owner / principal, and write them into the master CSV (new rows, or fill the owner on an existing row).

Every query is logged to LOG.csv (query, results, new profiles, credits). Stops when the credit budget is used.
Usage: python tools/bbb_search_first.py MASTER.csv LOG.csv [--credits 270] [--limit 10] [--skip N queries already run]
Needs FIRECRAWL_API_KEY.
"""
import csv, json, os, re, sys, time, urllib.error, urllib.request

KEY = os.environ["FIRECRAWL_API_KEY"]
METRO = set("""atlanta marietta roswell alpharetta sandy-springs smyrna decatur dunwoody peachtree-corners johns-creek kennesaw woodstock
lawrenceville duluth norcross stone-mountain tucker brookhaven east-point college-park buford cumming canton douglasville conyers
mcdonough peachtree-city fayetteville snellville lilburn suwanee acworth powder-springs austell mableton chamblee doraville lithonia
union-city fairburn stockbridge covington dallas newnan dacula loganville hiram palmetto riverdale morrow forest-park jonesboro
clarkston avondale-estates milton holly-springs ellenwood hampton locust-grove senoia tyrone villa-rica lawrenceville grayson
auburn winder monroe flowery-branch gainesville braselton hoschton powder-springs lithia-springs sugar-hill""".split())
OK_CAT = re.compile(r"remodel|construction|contractor|handyman|builder|renovat|home-improvement|kitchen|bath|basement|addition|design|carpent|cabinet", re.I)
BAD_CAT = re.compile(r"roof|plumb|electric|hvac|landscap|pest|clean|paving|fence|pool|window|paint|gutter|garage|concrete|flooring|tile", re.I)
TERMS = ["remodeling contractor", "kitchen remodeling", "bathroom remodeling", "basement finishing", "home addition contractor",
         "general contractor home renovation", "handyman remodeling", "design build remodeling", "whole house remodel", "home improvement contractor"]
PLACES = ["Atlanta GA", "Marietta GA", "Roswell GA", "Alpharetta GA", "Sandy Springs GA", "Smyrna GA", "Decatur GA", "Kennesaw GA",
          "Lawrenceville GA", "Peachtree City GA", "Cumming GA", "Woodstock GA", "Duluth GA", "Douglasville GA", "Stone Mountain GA", "McDonough GA"]


def queries():
    out = []
    for i in range(len(PLACES) * 2):          # mix terms and places so consecutive queries differ
        for j in range(len(TERMS)):
            out.append("%s %s BBB profile" % (TERMS[(i + j) % len(TERMS)], PLACES[(i * 3 + j) % len(PLACES)]))
    seen, uniq = set(), []
    for q in out:
        if q not in seen: seen.add(q); uniq.append(q)
    return uniq


def search(q, limit):
    body = {"query": q, "limit": limit, "includeDomains": ["bbb.org"], "scrapeOptions": {"formats": ["markdown"]}}
    for wait in (0, 8, 20, 45):
        time.sleep(wait)
        try:
            req = urllib.request.Request("https://api.firecrawl.dev/v2/search", json.dumps(body).encode(),
                                         {"Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
            return json.load(urllib.request.urlopen(req, timeout=180))
        except urllib.error.HTTPError as e:
            if e.code != 429: return {"_error": e.code}
        except Exception as e:
            return {"_error": str(e)[:50]}
    return {"_error": 429}


def parse(it):
    u = (it.get("url") or "").split("/addressId")[0]
    m = re.match(r"https://www\.bbb\.org/us/ga/([a-z\-]+)/profile/([a-z0-9\-]+)/", u + "/")
    if not m or m.group(1) not in METRO: return None, "outside metro/not GA profile"
    cat = m.group(2)
    if BAD_CAT.search(cat) or not OK_CAT.search(cat): return None, "category: " + cat
    md = it.get("markdown") or ""
    t = re.search(r"^#\s*(.+)$", md, re.M)
    name = (t.group(1) if t else it.get("title", "")).strip()
    mg = re.search(r"\*\*Business Management:\*\*\s*\n+\s*(.+)", md) or re.search(r"\*\*Principal Contacts\*\*\s*\n+\s*(.+)", md)
    raw = mg.group(1).strip() if mg else ""
    nm = re.match(r"(?:Mr\.|Mrs\.|Ms\.|Dr\.|Miss)?\s*(.+?)\s*,\s*(.+)$", raw)
    phones = lambda s: ["(%s) %s-%s" % x for x in re.findall(r"tel:\+?1?-?(\d{3})-?(\d{3})-?(\d{4})", s)]
    addl = md.split("Additional Phone Numbers")[-1][:400] if "Additional Phone Numbers" in md else ""
    web = re.search(r"\]\((https?://(?!www\.bbb\.org)[^)\s]+)\)", md.split("Business Details")[0] if "Business Details" in md else md)
    return {"url": u, "name": name, "city": m.group(1).replace("-", " ").title(), "raw": raw,
            "owner": nm.group(1).strip() if nm else "", "role": nm.group(2).strip() if nm else "",
            "main": phones(md)[:1], "addl": phones(addl), "cat": cat}, ""


def main():
    master, logp = sys.argv[1], sys.argv[2]
    arg = lambda k, d: type(d)(sys.argv[sys.argv.index(k) + 1]) if k in sys.argv else d
    budget, limit = arg("--credits", 270), arg("--limit", 10)
    rows = list(csv.DictReader(open(master))); cols = list(rows[0].keys())
    nk = lambda s: re.sub(r"[^a-z0-9]", "", s.lower())
    by_url = {r["bbb_url"].split("/addressId")[0]: r for r in rows if r.get("bbb_url")}
    by_name = {nk(r["business_name"]): r for r in rows}
    logf = open(logp, "a", newline=""); lw = csv.writer(logf)
    if os.path.getsize(logp) == 0: lw.writerow(["query", "results", "profiles_in_metro", "with_owner", "new_businesses", "owners_filled", "credits"])
    used = added = filled = 0
    seen_urls = set()
    for q in queries()[arg('--skip', 0):]:
        if used + 22 > budget: break
        d = search(q, limit)
        if "_error" in d:
            lw.writerow([q, "error %s" % d["_error"], 0, 0, 0, 0, 0]); logf.flush(); continue
        c = d.get("creditsUsed", 0); used += c
        data = d.get("data", {}); items = data.get("web", data) if isinstance(data, dict) else data
        n_in = n_own = n_new = n_fill = 0
        for it in items or []:
            p, why = parse(it)
            if not p or p["url"] in seen_urls: continue
            seen_urls.add(p["url"]); n_in += 1
            if not p["owner"]: continue
            n_own += 1
            hit = by_url.get(p["url"]) or by_name.get(nk(p["name"]))
            if hit:
                if not hit["owners_name"].strip() and not hit["treg_owner_name"]:
                    hit.update(owners_name=p["owner"], owner_name_source="BBB (search-first)", owner_name_status="verified", bbb_url=p["url"]); n_fill += 1
                continue
            r = {c2: "" for c2 in cols}
            r.update(business_name=p["name"], listed_phone=p["main"][0] if p["main"] else "", owners_name=p["owner"], city=p["city"],
                     owner_name_source="BBB (search-first)", owner_name_status="verified", owner_evidence=p["raw"], bbb_url=p["url"],
                     category="BBB: " + p["cat"], owners_number=p["addl"][0] if p["addl"] else "",
                     owner_number_source="BBB additional phone" if p["addl"] else "", other_phones="; ".join(p["addl"]))
            rows.append(r); by_url[p["url"]] = r; by_name[nk(p["name"])] = r; n_new += 1
        added += n_new; filled += n_fill
        lw.writerow([q, len(items or []), n_in, n_own, n_new, n_fill, c]); logf.flush()
        with open(master + ".tmp", "w", newline="") as f:
            w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
        os.replace(master + ".tmp", master)
        print("used %d | +%d new, %d filled | %s (new %d)" % (used, added, filled, q[:50], n_new), flush=True)
    print("DONE credits %d, new businesses %d, owners filled %d, rows %d" % (used, added, filled, len(rows)))


if __name__ == "__main__":
    main()
