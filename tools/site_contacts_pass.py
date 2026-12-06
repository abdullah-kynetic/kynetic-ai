#!/usr/bin/env python3
"""Free pass: emails and named contacts (with job titles) from each business's own website.

Usage: python tools/site_contacts_pass.py maps.json out_prefix [--workers 12]
Reads the same pages as site_owner_pass (home, about, team, contact...). Saves every email found
(mailto links and text) and every "Name, Title" pair, kept with the job title as written.
"""
import csv, json, re, sys, urllib.parse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import maps_owner_scraper as m

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,}")
JUNK_EMAIL = re.compile(r"(example\.|sentry|wixpress|@2x|\.png|\.jpg|\.jpeg|\.gif|\.webp|\.svg|your-?email|youremail|domain\.com|email@|name@|user@|test@|@sentry|godaddy|wordpress)", re.I)
TITLE = (r"(?:Owner|Co-?Owner|Founder|Co-?Founder|President|Vice President|VP(?: of [A-Za-z ]+)?|CEO|COO|CFO|Principal|Partner|"
         r"General Manager|Operations Manager|Office Manager|Project Manager|Production Manager|Sales Manager|Sales Representative|"
         r"Sales|Estimator|Senior Estimator|Designer|Lead Designer|Interior Designer|Design Consultant|Project Coordinator|Coordinator|"
         r"Superintendent|Foreman|Lead Carpenter|Director(?: of [A-Za-z ]+)?|Manager|Controller|Administrator|Dispatcher|Receptionist|"
         r"Project Estimator|Customer Service(?: Manager)?|Marketing(?: Manager| Director)?|Construction Manager|Field Manager)")
NAME = r"([A-Z][a-z]+(?:\s[A-Z]\.?)?\s[A-Z][a-zA-Z'\-]+)"
BAD = m.BAD_NAME_WORDS - {"Vice", "Manager", "Director", "Coordinator", "Controller", "Estimator", "Designer", "Superintendent", "Sales", "Lead"}


def page_urls(base, home):
    host = urllib.parse.urlparse(base).netloc
    urls = [base]
    for mm in re.finditer(r'href="([^"#]+)"', home):
        h = mm.group(1)
        if re.search(r"about|team|our-story|meet|owner|contact|leadership|who-we|staff|people", h, re.I) and not h.startswith(("mailto:", "tel:")):
            full = urllib.parse.urljoin(base, h)
            if urllib.parse.urlparse(full).netloc == host and full not in urls:
                urls.append(full)
    for pth in m.ABOUT_PATHS + ["/our-team/", "/team/", "/staff", "/people"]:
        full = urllib.parse.urljoin(base, pth)
        if full not in urls and len(urls) < 10:
            urls.append(full)
    return urls[:10]


def one(p):
    row = {"place_id": p.get("placeId", ""), "business_name": p.get("title", ""), "website": p.get("website") or "",
           "emails": "", "contacts": ""}
    if not row["website"]:
        return row
    base = row["website"] if row["website"].startswith("http") else "http://" + row["website"]
    home = m.fetch(base)
    emails, contacts = {}, {}
    for i, u in enumerate(page_urls(base, home)):
        h = home if i == 0 else m.fetch(u, 10)
        if not h:
            continue
        for mm in re.finditer(r'href="mailto:([^"?]+)', h):
            e = urllib.parse.unquote(mm.group(1)).strip().lower()
            if EMAIL_RE.fullmatch(e) and not JUNK_EMAIL.search(e):
                emails.setdefault(e, u)
        t = m.strip_html(h)
        t = re.sub(r"&#8221;|&#8220;|&quot;|&#8217;|&rsquo;|&rdquo;|&ldquo;|&amp;", " ", t)
        for e in EMAIL_RE.findall(t):
            e = e.lower()
            if not JUNK_EMAIL.search(e):
                emails.setdefault(e, u)
        for pat in (r"%s\s*[,\-–—|:/]\s*(%s)\b" % (NAME, TITLE), r"%s\s+(%s)\b" % (NAME, TITLE)):
            for mm in re.finditer(pat, t):
                nm, title = mm.group(1).strip(), mm.group(2).strip()
                toks = nm.replace(".", " ").split()
                if len(toks) >= 2 and not any(w in BAD for w in toks) and len(toks[0]) >= 3:
                    contacts.setdefault((nm, title), u)
    row["emails"] = "; ".join(sorted(emails))
    row["contacts"] = "; ".join("%s (%s)" % k for k in contacts)
    return row


def main():
    src, outp = sys.argv[1], sys.argv[2]
    workers = int(sys.argv[sys.argv.index("--workers") + 1]) if "--workers" in sys.argv else 12
    places = [p for p in json.load(open(src)) if m.keep_place(p, 10**9)[0] and p.get("website")]
    with ThreadPoolExecutor(workers) as ex:
        rows = list(ex.map(one, places))
    json.dump(rows, open(outp + ".json", "w"), indent=1)
    with open(outp + ".csv", "w", newline="") as f:
        w = csv.DictWriter(f, list(rows[0].keys())); w.writeheader(); w.writerows(rows)
    print("sites %d, with email %d, with named contact %d" % (len(rows), sum(1 for r in rows if r["emails"]), sum(1 for r in rows if r["contacts"])))


if __name__ == "__main__":
    main()
