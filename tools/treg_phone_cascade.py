#!/usr/bin/env python3
"""Owner phone finder from name + company website (no LinkedIn needed), pay-on-result Treg routes only.

Order (cheapest first): aiark.people.phone.find -> millionphones.people.phone.find.
Runs on owners in the master CSV who have no distinct number yet (no-number owners first, then Maps-only).
Every attempt is written back into the SAME master CSV (s_*_phone status columns, treg_phone, treg_phone_source).
Budget uses Treg's real charge (x-treg-cost-micro). Usage: python tools/treg_phone_cascade.py MASTER.csv [--budget 3.00]
Needs TREG_API_KEY_BLITZ.
"""
import csv, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request

KEY = os.environ.get("TREG_API_KEY_BLITZ", "")
spent = 0.0
RAW = []


def call(tool, query=None, body=None, cap="0.1"):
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
                j = json.load(r)
                if len(RAW) < 12: RAW.append((tool, c, json.dumps(j)[:400]))
                return j, c
        except urllib.error.HTTPError as e:
            txt = e.read()[:200]
            if e.code == 402 and b"insufficient_balance" in txt: raise SystemExit("Treg balance empty")
            if e.code in (429, 500, 502, 503): continue
            return {"_error": "http %d" % e.code}, 0.0
        except Exception as e:
            return {"_error": str(e)[:60]}, 0.0
    return {"_error": "retries"}, 0.0


def find_phone(o):
    """First phone-looking value under a key that mentions phone/mobile/number."""
    if isinstance(o, dict):
        for k, v in o.items():
            if re.search(r"phone|mobile|number|cell", k, re.I) and not re.search(r"count|credit|used|status|type", k, re.I):
                p = find_phone(v) if not isinstance(v, str) else v
                if isinstance(p, str) and len(re.sub(r"\D", "", p)) >= 10: return p
        for v in o.values():
            p = find_phone(v)
            if p: return p
    elif isinstance(o, list):
        for v in o:
            p = find_phone(v)
            if p: return p
    elif isinstance(o, str) and re.fullmatch(r"\+?[\d\s().\-]{10,18}", o.strip()) and len(re.sub(r"\D", "", o)) >= 10:
        return o
    return None


def split_name(full):
    full = re.sub(r"[“”\"].*?[“”\"]", " ", full)           # drop nicknames in quotes
    full = full.split(",")[0]                                # drop ", Jr." / ", LEED-AP"
    parts = [p for p in re.sub(r"[^A-Za-z.'\- ]", " ", full).split() if p.strip(".")]
    parts = [p for p in parts if p.lower().strip(".") not in ("jr", "sr", "ii", "iii", "iv", "dr", "mr", "mrs")]
    return (parts[0], parts[-1]) if len(parts) >= 2 else ("", "")


def domain(site):
    h = urllib.parse.urlparse(site if site.startswith("http") else "http://" + site).netloc.lower()
    return h[4:] if h.startswith("www.") else h


def r_crawl4ai(fn, ln, dom):
    return call("crawl4ai.people.phone.find", query={"name": fn + " " + ln, "domain": dom}, cap="0.005")


def r_aiark(fn, ln, dom):
    return call("aiark.people.phone.find", body={"name": fn + " " + ln, "domain": dom}, cap="0.05")


def r_million(fn, ln, dom):
    return call("millionphones.people.phone.find", query={"first_name": fn, "last_name": ln, "company_domain": dom}, cap="0.1")


# crawl4ai.people.phone.find was dropped: it returns the COMPANY line (company_phone), not the person's number.
STEPS = [("aiark", r_aiark, 0.03), ("million", r_million, 0.08)]


def save(rows, cols, path):
    with open(path + ".tmp", "w", newline="") as f:
        w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)
    os.replace(path + ".tmp", path)


def main():
    path = sys.argv[1]
    budget = float(sys.argv[sys.argv.index("--budget") + 1]) if "--budget" in sys.argv else 3.0
    rows = list(csv.DictReader(open(path)))
    cols = list(rows[0].keys())
    for c in ["treg_phone", "treg_phone_source"] + ["s_%s_phone" % s[0] for s in STEPS]:
        if c not in cols: cols.append(c)
    for r in rows:
        for c in cols: r.setdefault(c, "")
    valid = lambda r: r["treg_owner_name"] and not r["treg_review"].startswith("reject")
    name = lambda r: r["owners_name"].strip() or (r["treg_owner_name"] if valid(r) else "")
    distinct = lambda r: (r["owners_number"].strip() and "same as Maps" not in r["owner_number_source"]) or r["treg_phone"]
    todo = [r for r in rows if name(r) and not distinct(r) and r["website"] and domain(r["website"]) and split_name(name(r))[0]]
    todo.sort(key=lambda r: bool(r["owners_number"].strip()))      # owners with no number at all first
    print("owners to enrich: %d, budget $%.2f" % (len(todo), budget), flush=True)
    hits = 0
    for r in todo:
        fn, ln = split_name(name(r)); dom = domain(r["website"])
        for key, fn_call, worst in STEPS:
            col = "s_%s_phone" % key
            if r[col]: continue
            if spent + worst > budget:
                print("budget reached $%.4f" % spent, flush=True); save(rows, cols, path); return report(rows, hits)
            j, c = fn_call(fn, ln, dom)
            ph = find_phone(j) if c > 0 else None
            if "_error" in j: r[col] = "error:" + j["_error"]
            elif ph: r[col] = "hit"
            elif c > 0: r[col] = "charged-no-number"
            else: r[col] = "empty"
            if ph:
                r["treg_phone"], r["treg_phone_source"] = ph, key; hits += 1; break
        save(rows, cols, path)
        print("%d hits | $%.4f | %s (%s)" % (hits, spent, name(r)[:25], r["treg_phone_source"] if r["treg_phone"] else "-"), flush=True)
    save(rows, cols, path); report(rows, hits)


def report(rows, hits):
    print("\nSPENT $%.4f, numbers found %d" % (spent, hits))
    for key, _, _ in STEPS:
        v = [r["s_%s_phone" % key] for r in rows if r["s_%s_phone" % key]]
        print("%-8s tried %3d hit %3d empty %3d other %3d" % (key, len(v), v.count("hit"), v.count("empty"), len(v) - v.count("hit") - v.count("empty")))
    for x in RAW[:8]: print("RAW", x)


if __name__ == "__main__":
    main()
