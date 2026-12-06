#!/usr/bin/env python3
"""Pay-on-result owner finder: tries Treg people routes in a fixed order per business, cheapest first.

Order: icypeas -> crawl4ai -> leadmagic -> hunter.companies.emails -> crustdata (last resort).
Every attempt is written into ONE master CSV (the same file is rewritten after every business), in per-scraper
status columns, so a business that missed is never searched again by the same scraper.
Statuses: hit | empty (no rows, free) | no-owner (rows came back but none had an owner-type title) | error:...
Budget uses the real charge from Treg's x-treg-cost-micro header. Stops at --target owners or --budget USD.
Usage: python tools/treg_owner_cascade.py MASTER.csv [--budget 1.00] [--target 50] [--rows 3]
       [--only crawl4ai] [--include-owned]   (--only runs a single scraper; --include-owned also runs rows that
       already have an owner from another source and records whether Treg agrees; rejected Treg rows are
       cleared into treg_prev and re-run)
Needs TREG_API_KEY_BLITZ in the environment.
"""
import csv, json, os, re, shutil, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone

KEY = os.environ.get("TREG_API_KEY_BLITZ", "")
TITLES = ["Owner", "Founder", "Co-Founder", "President", "Principal", "CEO"]
OWNER_RE = re.compile(r"(?<!vice )\b(owner|founder|co-?founder|president|principal|ceo|chief executive|proprietor|managing (member|partner)|partner)\b", re.I)
SCRAPERS = ["icypeas", "crawl4ai", "leadmagic", "hunter", "crustdata"]
SKIP_HOSTS = ("homedepot.com", "facebook.com", "houzz.com", "angi.com", "yelp.com", "google.com", "instagram.com",
              "linkedin.com", "thumbtack.com", "angieslist.com", "wixsite.com", "business.site")
NEW_COLS = ["treg_owner_name", "treg_owner_title", "treg_owner_linkedin", "treg_owner_email", "treg_source",
            "treg_status", "treg_cost_usd", "treg_checked_at"] + ["s_" + s for s in SCRAPERS]
spent = 0.0


def call(tool, body=None, query=None, cap="0.05"):
    global spent
    url = "https://treg.to/call/" + tool + ("?" + urllib.parse.urlencode(query) if query else "")
    req = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None,
                                 {"X-Treg-Token": KEY, "X-Treg-Route-Max-Cost": cap, "Content-Type": "application/json"},
                                 method="POST" if body is not None else "GET")
    for wait in (0, 6, 20):
        time.sleep(wait)
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                c = int(r.headers.get("x-treg-cost-micro", 0)) / 1e6
                spent += c
                return json.load(r), c
        except urllib.error.HTTPError as e:
            txt = e.read()[:300]
            if e.code == 402 and b"insufficient_balance" in txt:
                raise SystemExit("Treg balance empty")
            if e.code in (429, 500, 502, 503):
                continue
            return {"_error": "http %d %s" % (e.code, txt.decode("utf8", "ignore")[:80])}, 0.0
        except Exception as e:
            return {"_error": str(e)[:80]}, 0.0
    return {"_error": "retries exhausted"}, 0.0


def find_url(o):
    m = re.search(r"https?://[a-z.]*linkedin\.com/in/[^\"' ,}]+", json.dumps(o))
    return m.group(0) if m else ""


def pick(rows, name_fn, title_fn, email_fn=lambda r: "", need_title=True):
    for r in rows:
        nm, tt = name_fn(r).strip(), (title_fn(r) or "").strip()
        if nm and (OWNER_RE.search(tt) or not need_title):
            return {"name": nm, "title": tt, "linkedin": find_url(r), "email": email_fn(r) or ""}
    return None


def s_icypeas(dom, n):
    j, c = call("icypeas.people.search", {"query": {"currentCompanyWebsite": {"include": [dom]},
                "currentJobTitle": {"include": TITLES}}, "pagination": {"size": n}})
    if "_error" in j: return "error:" + j["_error"], c, None
    rows = j.get("leads") or []
    if not rows: return "empty", c, None
    hit = pick(rows, lambda r: "%s %s" % (r.get("firstname", ""), r.get("lastname", "")),
               lambda r: r.get("headline") or r.get("currentJobTitle") or "")  # headline must itself say owner/founder/etc.
    return ("hit" if hit else "no-owner"), c, hit


def s_crawl4ai(dom, n):
    j, c = call("crawl4ai.people.search", {"where": {"company": {"domain": dom},
                "person": {"seniority": ["owner_founder", "c_level"]}}, "limit": n})
    if "_error" in j: return "error:" + j["_error"], c, None
    rows = j.get("data") or []
    if not rows: return "empty", c, None
    def title(r):
        return r.get("title") or r.get("job_title") or (r.get("insight") or {}).get("title") or (r.get("insight") or {}).get("seniority", "")
    hit = pick(rows, lambda r: "%s %s" % (r.get("first_name", ""), r.get("last_name", "")),
               lambda r: ("owner/founder " if (r.get("insight") or {}).get("seniority") == "owner_founder" else "") + str(title(r)),
               lambda r: (r.get("email") or {}).get("value", "") if isinstance(r.get("email"), dict) else "")
    return ("hit" if hit else "no-owner"), c, hit


def s_leadmagic(dom, n):
    j, c = call("leadmagic.x.employee-finder", {"company_domain": dom, "limit": n})
    if "_error" in j: return "error:" + j["_error"], c, None
    rows = j.get("data") or []
    if not rows: return "empty", c, None
    hit = pick(rows, lambda r: r.get("full_name") or "", lambda r: r.get("title") or "")
    return ("hit" if hit else "no-owner"), c, hit


def s_hunter(dom, n):
    j, c = call("hunter.companies.emails", query={"domain": dom, "limit": 10, "type": "personal", "seniority": "executive"}, cap="0.06")
    if "_error" in j: return "error:" + j["_error"], c, None
    rows = ((j.get("data") or {}).get("emails")) or []
    if not rows: return "empty", c, None
    hit = pick(rows, lambda r: ("%s %s" % (r.get("first_name") or "", r.get("last_name") or "")),
               lambda r: r.get("position") or "", lambda r: r.get("value") or "")
    return ("hit" if hit else "no-owner"), c, hit


def s_crustdata(dom, n):
    f = {"op": "and", "conditions": [
        {"field": "experience.employment_details.current.company_website_domain", "type": "=", "value": dom},
        {"field": "experience.employment_details.current.title", "type": "in", "value": TITLES + ["Managing Partner", "Managing Member"]}]}
    j, c = call("crustdata.people.search", {"filters": f, "limit": n, "fields": [
        "basic_profile.name", "experience.employment_details.current", "social_handles"]}, cap="0.08")
    if "_error" in j: return "error:" + j["_error"], c, None
    rows = j.get("profiles") or []
    if not rows: return "empty", c, None
    def title(r):
        cur = ((r.get("experience") or {}).get("employment_details") or {}).get("current") or []
        for x in cur:
            if dom in (x.get("company_website") or ""): return x.get("title") or ""
        return cur[0].get("title", "") if cur else ""
    hit = pick(rows, lambda r: (r.get("basic_profile") or {}).get("name", ""), title)
    return ("hit" if hit else "no-owner"), c, hit


FUNCS = {"icypeas": s_icypeas, "crawl4ai": s_crawl4ai, "leadmagic": s_leadmagic, "hunter": s_hunter, "crustdata": s_crustdata}
WORST = {"icypeas": 0.002, "crawl4ai": 0.004, "leadmagic": 0.005, "hunter": 0.03, "crustdata": 0.03}


def domain(site):
    h = urllib.parse.urlparse(site if site.startswith("http") else "http://" + site).netloc.lower()
    h = h[4:] if h.startswith("www.") else h
    return "" if (not h or any(h.endswith(s) for s in SKIP_HOSTS)) else h


def save(rows, cols, path):
    tmp = path + ".tmp"
    with open(tmp, "w", newline="") as f:
        w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
    os.replace(tmp, path)


def main():
    path = sys.argv[1]
    arg = lambda k, d: type(d)(sys.argv[sys.argv.index(k) + 1]) if k in sys.argv else d
    budget, target, nrows = arg("--budget", 1.0), arg("--target", 50), arg("--rows", 3)
    only = arg("--only", "")
    scrapers = [only] if only else SCRAPERS
    rows = list(csv.DictReader(open(path)))
    cols = list(rows[0].keys())
    for c in NEW_COLS + ["treg_prev", "treg_review"]:
        if c not in cols: cols.append(c)
    for r in rows:
        for c in NEW_COLS + ["treg_prev", "treg_review"]: r.setdefault(c, "")
        if r["treg_status"] == "rejected":   # keep the old answer in treg_prev, free the row for a re-run
            r["treg_prev"] = "%s | %s | via %s | %s" % (r["treg_owner_name"], r["treg_owner_title"], r["treg_source"], r["treg_review"])
            for c in ("treg_owner_name", "treg_owner_title", "treg_owner_linkedin", "treg_owner_email", "treg_source", "treg_review"):
                r[c] = ""
            r["treg_status"] = ""
    inc = "--include-owned" in sys.argv
    todo = [r for r in rows if r.get("website") and (inc or not r["owners_name"].strip()) and not r["treg_owner_name"]
            and domain(r["website"]) and not all(r["s_" + x] for x in scrapers)]
    # no-owner rows first, then by review count
    todo.sort(key=lambda r: (bool(r["owners_name"].strip()), -int(float(r.get("reviews") or 0))))
    found = sum(1 for r in rows if r["treg_owner_name"])
    print("candidates %d, already found by Treg %d, budget $%.2f, target %d" % (len(todo), found, budget, target), flush=True)
    for r in todo:
        if found >= target: break
        dom = domain(r["website"])
        hit = None
        for s in scrapers:
            if r["s_" + s]:           # already tried this scraper for this business: never repeat
                continue
            if spent + WORST[s] > budget:
                print("budget reached at $%.4f" % spent, flush=True); save(rows, cols, path); return report(rows, spent)
            st, c, h = FUNCS[s](dom, nrows)
            r["s_" + s] = st
            r["treg_cost_usd"] = "%.5f" % (float(r["treg_cost_usd"] or 0) + c)
            r["treg_checked_at"] = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M")
            if h:
                r["treg_owner_name"], r["treg_owner_title"], r["treg_owner_linkedin"], r["treg_owner_email"] = h["name"], h["title"], h["linkedin"], h["email"]
                r["treg_source"], r["treg_status"] = s, "found"
                if r["owners_name"].strip():
                    a, b = r["owners_name"].lower().split(), h["name"].lower().split()
                    r["treg_review"] = "agrees with existing owner" if (a and b and a[-1] == b[-1]) else "differs from existing owner: " + r["owners_name"]
                found += 1; hit = h; break
        if not hit and all(r["s_" + x] for x in scrapers):
            r["treg_status"] = "none found"
        save(rows, cols, path)
        print("%d/%d %s %s -> %s | $%.4f" % (found, target, r["business_name"][:30], dom,
              hit["name"] + " (" + hit["title"][:30] + ") via " + r["treg_source"] if hit else "none", spent), flush=True)
    save(rows, cols, path)
    report(rows, spent)


def report(rows, sp):
    print("\nSPENT $%.4f" % sp)
    for s in SCRAPERS:
        vals = [r["s_" + s] for r in rows if r["s_" + s]]
        if not vals: continue
        print("%-10s tried %3d  hit %3d  empty %3d  no-owner %3d  error %2d" % (
            s, len(vals), vals.count("hit"), vals.count("empty"), vals.count("no-owner"),
            sum(1 for v in vals if v.startswith("error"))))
    print("owners found: %d" % sum(1 for r in rows if r["treg_owner_name"]))


if __name__ == "__main__":
    main()
