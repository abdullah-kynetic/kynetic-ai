#!/usr/bin/env python3
"""Google Maps -> BBB -> website -> reviews owner lead scraper (read-only, no outreach).

Pipeline per metro:
  1. Apify Google Maps scraper finds businesses for <niche> in <city>.
  2. Keep only businesses with fewer than --max-reviews (default 150) reviews.
  3. BBB profile (via Firecrawl, BBB blocks plain requests) for owner name + phone.
  4. The business's own site for owner name + phone (plain fetch, free).
  5. If no owner name yet, take the name most often tied to "owner" in Google reviews
     (Apify reviews scraper) and label it INFERRED.
Writes CSV (business name, listed phone, owners number, owners name, website + source columns).
Env: APIFY_API_TOKEN, FIRECRAWL_API_KEY. Secrets are never printed or written.

Usage: python tools/maps_owner_scraper.py --niche "remodeling contractor" \
         --city "Atlanta, GA" --out out_dir [--target 100] [--stage maps|enrich|all]
"""
import argparse, collections, csv, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

APIFY = "https://api.apify.com/v2"
FIRE = "https://api.firecrawl.dev/v2"
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36"
BLOCKED_STATES = {"FL", "OK"}  # house rule: never prospect Florida or Oklahoma
EXCLUDE_NAMES = ("am-1 roofing", "am1 roofing")
CHAINS = ("home depot", "lowe's", "lowes", "sears", "re-bath", "bath fitter", "closet factory",
          "closets by design", "california closets", "floor & decor", "lumber liquidators", "angi", "homeadvisor")
PHONE_RE = re.compile(r"\(?\b([2-9]\d{2})\)?[\s.\-]?(\d{3})[\s.\-](\d{4})\b")
OWNER_ROLE = r"(?:[Oo]wner|[Ff]ounder|[Pp]resident|[Pp]rincipal|CEO|[Pp]roprietor|[Cc]o-[Oo]wner|[Oo]perator)"
NAME = r"([A-Z][a-z]+(?:\s[A-Z]\.?)?(?:\s[A-Z][a-z]+(?:-[A-Z][a-z]+)?)?)"
STOP = set("""The This That They There Our Your Their And But For With From Great Good Best Very Highly Would Will Thank
Thanks Remodeling Kitchen Bath Bathroom Construction Home Homes House Company Team Crew Atlanta Dallas Texas Georgia
California Los Angeles Fort Worth Great Amazing Excellent Work Job Project Contractor Contractors Definitely
I We He She It You My Mr Mrs Ms Dr Overall Also Just Had Have Not Was Were Are Can Cannot Did Does Got Get Started
Came Would Could Should After Before When What Which While Every Each Highly Recommend Recommended Professional
Owner Manager Foreman Staff Office Quality Price Pricing Estimate Quote Call Called Email Emailed Showed Showing
Renovation Renovations Once Beware Dear Three Two One Four Loving Throughout Chef Mister Nevada Buckhead Associations Opt Id
Bathrooms Kitchens Design Designs Studio Group Services Service Contracting Builders Building Floors Flooring Cabinets
Cabinetry Interior Interiors Please Hello Hi Hey Today Yesterday Everyone Everything Anyone Someone Overall Next Last
First Second Third Always Never Highly Super Awesome Fantastic Wonderful Excellent Outstanding Perfect Amazing Absolutely
Definitely Unfortunately Honestly Recently Initially Eventually Finally Although However Since Because Being Both
January February March April May June July August September October November December Monday Tuesday Wednesday
Thursday Friday Saturday Sunday San Santa Beverly Hills Hollywood Pasadena Burbank Glendale Irvine Plano Frisco
McKinney Arlington Garland Irving Richardson Sandy Springs Marietta Decatur Alpharetta Roswell Smyrna Duluth Dunwoody""".split())


def phone_fmt(m):
    return "(%s) %s-%s" % m.groups()


def phones_in(text):
    out = []
    for m in PHONE_RE.finditer(text or ""):
        p = phone_fmt(m)
        if p not in out:
            out.append(p)
    return out


def digits(p):
    return re.sub(r"\D", "", p or "")[-10:]


def http_json(url, body=None, headers=None, timeout=300):
    req = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None,
                                 {"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


# ---------- stage 1: Google Maps (Apify) ----------
def apify_run(actor, payload, max_usd):
    tok = os.environ["APIFY_API_TOKEN"]
    url = "%s/acts/%s/run-sync-get-dataset-items?token=%s&maxTotalChargeUsd=%s" % (APIFY, actor, tok, max_usd)
    for wait in (0, 10, 30):
        time.sleep(wait)
        try:
            return http_json(url, payload)
        except urllib.error.HTTPError as e:
            msg = e.read()[:300].decode("utf8", "ignore")
            if e.code not in (408, 429, 500, 502, 503):
                raise RuntimeError("apify %s: %s" % (e.code, msg))
    raise RuntimeError("apify failed after retries")


DEFAULT_TERMS = ["remodeling contractor", "kitchen remodeling", "bathroom remodeling", "home renovation contractor",
                 "general contractor remodel", "home addition contractor", "basement finishing",
                 "design build remodeling", "whole house remodel", "handyman remodeling"]


def stage_maps(niche, city, per_search, max_usd, terms=None):
    """per_search 0 = no per-search limit (the Apify run still stops at max_usd)."""
    payload = {"searchStringsArray": terms or DEFAULT_TERMS, "locationQuery": city,
               "language": "en", "maxReviews": 0, "scrapeContacts": False, "skipClosedPlaces": True,
               "scrapePlaceDetailPage": False}
    if per_search:
        payload["maxCrawledPlacesPerSearch"] = per_search
    return apify_run("compass~crawler-google-places", payload, max_usd)


def keep_place(p, max_reviews):
    name = (p.get("title") or "").lower()
    if p.get("permanentlyClosed") or p.get("temporarilyClosed"):
        return False, "closed"
    if any(x in name for x in EXCLUDE_NAMES):
        return False, "do-not-call list"
    if any(x in name for x in CHAINS):
        return False, "chain"
    if (p.get("state") or "").upper() in BLOCKED_STATES:
        return False, "blocked state"
    cat = (p.get("categoryName") or "").lower()
    if cat and not re.search(r"contractor|remodel|builder|construction|handyman|carpent|renovat|kitchen|bathroom|cabinet maker|design.build|general", cat):
        return False, "category: " + cat
    if re.search(r"store|supplier|showroom|supply|agency|designer|cleaning|landscap", cat):
        return False, "category: " + cat
    rc = p.get("reviewsCount")
    if rc is None:
        rc = 0
    if rc >= max_reviews:
        return False, "%s reviews" % rc
    return True, ""


# ---------- stage 3: BBB via Firecrawl ----------
class Fire:
    def __init__(self, cap):
        self.key, self.used, self.cap = os.environ["FIRECRAWL_API_KEY"], 0, cap

    def scrape(self, url, fmt="markdown"):
        if self.used >= self.cap:
            raise RuntimeError("firecrawl credit cap")
        for wait in (0, 6, 20):
            time.sleep(wait + 0.5)
            try:
                d = http_json(FIRE + "/scrape", {"url": url, "formats": [fmt], "onlyMainContent": False,
                                                 "proxy": "auto"},
                              {"Authorization": "Bearer " + self.key}, 120)
                data = d.get("data", {})
                self.used += data.get("metadata", {}).get("creditsUsed", 1)
                return data.get(fmt) or ""
            except urllib.error.HTTPError as e:
                if e.code != 429:
                    self.used += 1
                    return ""
            except Exception:
                return ""
        return ""


def norm_words(s):
    s = re.sub(r"\b(llc|inc|co|corp|company|the|and|of)\b", " ", s.lower())
    return [w for w in re.sub(r"[^a-z0-9 ]", " ", s).split() if len(w) > 1]


def bbb_lookup(fire, name, city, state):
    """One Firecrawl search (profile markdown included). Returns owner, role and extra phones."""
    if fire.used >= fire.cap:
        raise RuntimeError("firecrawl credit cap")
    d = None
    for wait in (0, 8, 20, 45):  # Firecrawl returns 429 when called too fast; wait and retry
        time.sleep(wait)
        try:
            d = http_json(FIRE + "/search", {"query": "%s %s %s BBB" % (name, city, state), "limit": 1,
                          "includeDomains": ["bbb.org"], "scrapeOptions": {"formats": ["markdown"]}},
                          {"Authorization": "Bearer " + fire.key}, 120)
            break
        except urllib.error.HTTPError as e:
            if e.code != 429:
                break
        except Exception:
            break
    if d is None:
        return {}
    fire.used += d.get("creditsUsed", 3)
    data = d.get("data", {})
    items = data.get("web", data) if isinstance(data, dict) else data
    sig = norm_words(name)[:3]
    for it in items or []:
        u = it.get("url", "")
        if "/profile/" not in u:
            continue
        slug = re.sub(r"[^a-z0-9]", "", u.split("/profile/")[-1])
        if not sig or sum(1 for w in sig if w in slug) < min(2, len(sig)):
            continue
        md = it.get("markdown") or ""
        ust = re.match(r"https://www\.bbb\.org/us/([a-z]{2})/", u)
        if ust and state and ust.group(1).upper() != state.upper():
            continue
        mg = re.search(r"\*\*Business Management:\*\*\s*\n+\s*(.+)", md)
        pc = re.search(r"\*\*Principal Contacts\*\*\s*\n+\s*(.+)", md)
        raw = (mg.group(1) if mg else (pc.group(1) if pc else "")).strip()
        owner = role = ""
        nm = re.match(r"(?:Mr\.|Mrs\.|Ms\.|Dr\.|Miss)?\s*([A-Z][A-Za-z'\-]+(?:\s[A-Z]\.?)?(?:\s[A-Z][A-Za-z'\-]+)+)\s*,\s*(.+)$", raw)
        if nm:
            owner, role = nm.group(1).strip(), nm.group(2).strip()
        addl = md.split("Additional Phone Numbers")[-1][:400] if "Additional Phone Numbers" in md else ""
        tel = re.findall(r"tel:\+?1?-?(\d{3})-?(\d{3})-?(\d{4})", addl)
        phones = ["(%s) %s-%s" % t for t in tel]
        main = [("(%s) %s-%s" % t) for t in re.findall(r"tel:\+?1?-?(\d{3})-?(\d{3})-?(\d{4})", md)]
        return {"url": u.split("/addressId")[0], "management": raw, "owner": owner, "role": role,
                "phones": phones, "main_phones": main[:2]}
    return {}


# ---------- stage 4: own website ----------
def fetch(url, timeout=15):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            if "html" not in (r.headers.get("Content-Type") or ""):
                return ""
            return r.read(600000).decode("utf8", "ignore")
    except Exception:
        return ""


def strip_html(h):
    h = re.sub(r"(?is)<(script|style|noscript).*?</\1>", " ", h)
    t = re.sub(r"(?s)<[^>]+>", " ", h)
    t = re.sub(r"&nbsp;|&#160;", " ", t).replace("&amp;", "&")
    return re.sub(r"\s+", " ", t)


BAD_TOKENS = STOP | {"Founder", "Co", "Id", "Dear", "Opt", "Associations", "Inc", "Llc", "Ceo"}
ABOUT_PATHS = ["/about", "/about-us", "/about-us/", "/our-story", "/team", "/our-team", "/meet-the-team", "/meet-our-team",
               "/contact", "/contact-us", "/meet-the-owner", "/leadership", "/company", "/who-we-are"]
ROLE_TITLES = r"(?:[Oo]wner|[Ff]ounder|[Cc]o-?[Ff]ounder|[Pp]resident|[Pp]roprietor|CEO|[Pp]rincipal|[Cc]o-?[Oo]wner|[Oo]wner/[Oo]perator|[Ff]ounder\s*(?:&|and)\s*CEO)"
BAD_NAME_WORDS = BAD_TOKENS | {"Licensed", "Insured", "Years", "Experience", "Meet", "Our", "About", "Contact", "Phone", "Call",
                               "Mail", "Email", "Address", "Quote", "Free", "Visionary", "Lead", "Chief", "Senior", "Junior",
                               "Architectural", "Designer", "Project", "Sales", "Marketing", "Estimator", "Superintendent", "Vice", "Coordinator", "Controller", "Client", "Business", "Management", "Pet", "Holidays", "Transparency", "Same", "Infrastructure", "Manager", "Director", "Assistant"}


def good_name(n, biz_words=()):
    toks = n.replace(".", " ").split()
    if len(toks) < 2 or len(toks) > 4:
        return False
    if any(t in BAD_NAME_WORDS or len(t) < 2 for t in toks) or any(t.lower() in biz_words for t in toks):
        return False
    return all(re.fullmatch(r"[A-Z][a-zA-Z'\-]+|[A-Z]", t) for t in toks) and len(toks[0]) >= 3 and len(toks[-1]) >= 3


def jsonld_people(html):
    out = []
    for blk in re.findall(r'(?is)<script[^>]+application/ld\+json[^>]*>(.*?)</script>', html):
        try:
            data = json.loads(blk.strip())
        except Exception:
            continue
        stack = [data]
        while stack:
            x = stack.pop()
            if isinstance(x, list):
                stack.extend(x)
            elif isinstance(x, dict):
                for k in ("founder", "founders", "owner", "employee", "member"):
                    v = x.get(k)
                    for it in (v if isinstance(v, list) else [v] if v else []):
                        nm = it.get("name") if isinstance(it, dict) else (it if isinstance(it, str) else "")
                        if nm and k in ("founder", "founders", "owner"):
                            out.append((nm.strip(), "schema.org " + k))
                tel = x.get("telephone")
                stack.extend(v for v in x.values() if isinstance(v, (dict, list)))
    return out


def website_lookup(site, listed_digits, biz_name=""):
    out = {"owner": "", "owner_quote": "", "phones": [], "pages": []}
    if not site:
        return out
    base = site if site.startswith("http") else "http://" + site
    biz_words = set(norm_words(biz_name))
    host = urllib.parse.urlparse(base).netloc
    urls = [base]
    home = fetch(base)
    if not home and host.startswith("www."):
        home = fetch(base.replace("//www.", "//", 1))
    for mm in re.finditer(r'href="([^"#]+)"', home):
        h = mm.group(1)
        if re.search(r"about|team|our-story|meet|owner|contact|leadership|who-we", h, re.I) and not h.startswith(("mailto:", "tel:")):
            full = urllib.parse.urljoin(base, h)
            if urllib.parse.urlparse(full).netloc == host and full not in urls:
                urls.append(full)
    for pth in ABOUT_PATHS:  # common pages even when not linked
        full = urllib.parse.urljoin(base, pth)
        if full not in urls and len(urls) < 9:
            urls.append(full)
    cands = collections.Counter()
    quotes = {}
    for i, u in enumerate(urls[:9]):
        h = home if i == 0 else fetch(u, 10)
        if not h:
            continue
        out["pages"].append(u)
        for nm, why in jsonld_people(h):
            if good_name(nm, biz_words):
                cands[nm] += 4
                quotes.setdefault(nm, why)
        t = strip_html(h)
        t = re.sub(r"&#8221;|&#8220;|&quot;|&#8217;|&rsquo;|&rdquo;|&ldquo;", " ", t)
        pats = [r"%s\s*[,\-\u2013\u2014|:/]\s*(?:the\s)?(?:[A-Za-z&]+\s){0,2}?%s" % (NAME, ROLE_TITLES),
                r"%s\s*[,\-\u2013\u2014|:]?\s*%s\b" % (NAME, ROLE_TITLES),
                r"%s\s*[,\-\u2013\u2014|:]?\s*(?:the\s)?" % ROLE_TITLES + NAME,
                r"(?:[Oo]wned|[Ff]ounded|[Rr]un|[Oo]perated|[Ll]ed)\s+by\s+%s" % NAME,
                r"(?:I'm|I am|my name is|My name is|Hi,? I'm|Hello,? I'm)\s+%s" % NAME,
                r"%s\s+(?:founded|started|owns|opened)\s" % NAME,
                r"(?:[Mm]eet|[Hh]ello from)\s+%s" % NAME]
        for pi, pat in enumerate(pats):
            for mm in re.finditer(pat, t):
                nm = mm.group(1).strip()
                if good_name(nm, biz_words):
                    w = 3 if pi < 4 else 2
                    cands[nm] += w + (1 if i > 0 else 0)
                    if nm not in quotes:
                        st = max(0, mm.start() - 40)
                        quotes[nm] = t[st:mm.end() + 40].strip()
        for tm in re.finditer(r'href="tel:([^"]+)"', h):
            d = re.sub(r"\D", "", tm.group(1))[-10:]
            if len(d) == 10:
                ph = "(%s) %s-%s" % (d[:3], d[3:6], d[6:])
                if ph not in out["phones"]:
                    out["phones"].append(ph)
        for ph in phones_in(t):
            if ph not in out["phones"]:
                out["phones"].append(ph)
    if cands:
        nm, sc = cands.most_common(1)[0]
        out["owner"], out["owner_quote"] = nm, quotes.get(nm, "")
    out["phones"] = [x for x in out["phones"] if x[1:4] not in ("012", "000", "555") and x[6:9] != "555"]
    return out


def owner_phone_from_site(t_phones, owner_ctx):
    return ""


# ---------- stage 5: reviews fallback ----------
def reviews_infer(place_ids, max_reviews_each, max_usd, extra_stop=None):
    items = apify_run("compass~crawler-google-places", {
        "placeIds": place_ids, "maxReviews": max_reviews_each, "reviewsSort": "newest", "language": "en",
        "scrapeReviewerName": False, "scrapePlaceDetailPage": False, "maxCrawledPlacesPerSearch": 1,
        "scrapeContacts": False}, max_usd) if place_ids else []
    res = {}
    for it in items:
        pid = it.get("placeId")
        counts = collections.Counter()
        quotes = {}
        texts = [(r.get("text") or "") for r in it.get("reviews") or []]
        for tx in texts:
            for m in re.finditer(r"\b%s\b" % NAME, tx):
                n = m.group(1)
                first = n.split()[0]
                if first in STOP or first.lower() in (extra_stop or {}).get(pid, ()) or len(first) < 3:
                    continue
                ctx = tx[max(0, m.start() - 60):m.end() + 60]
                weight = 1 + (2 if re.search(OWNER_ROLE + "|boss|his team|his crew|his guys", ctx, re.I) else 0)
                counts[first] += weight
                quotes.setdefault(first, ctx.strip())
        if counts and counts.most_common(1)[0][1] >= 4:
            name, c = counts.most_common(1)[0]
            res[pid] = {"name": name, "mentions": c, "quote": quotes[name]}
    return res


STATE_ABBR = {"Georgia": "GA", "California": "CA", "Texas": "TX"}
TOLL_FREE = {"800", "833", "844", "855", "866", "877", "888"}
BAD_TOKENS = STOP | {"Founder", "Co", "Id", "Dear", "Opt", "Associations", "Inc", "Llc", "Ceo"}


def clean(r):
    """Drop obviously bad parses: junk names, toll-free or 555 numbers."""
    nm = r["owners_name"]
    toks = nm.replace(".", " ").split()
    if nm and r["owner_name_status"] == "verified" and r["owner_name_source"] == "website":
        full = len(toks) >= 2 and all(len(t) >= 3 for t in toks[:2]) and not any(t in BAD_TOKENS for t in toks)
        if not full:
            r["owners_name"] = r["owner_name_source"] = r["owner_name_status"] = r["owner_evidence"] = ""
    um = re.match(r"https://www\.bbb\.org/us/([a-z]{2})/", r.get("bbb_url", ""))
    st = STATE_ABBR.get(r.get("state", ""), r.get("state", ""))
    if um and st and len(st) == 2 and um.group(1).upper() != st.upper():
        # BBB profile is for a different business in another state: drop everything taken from it
        if r["owner_name_source"] == "BBB":
            r["owners_name"] = r["owner_name_source"] = r["owner_name_status"] = r["owner_evidence"] = ""
        if r["owner_number_source"].startswith("BBB"):
            r["owners_number"] = r["owner_number_source"] = ""
        r["bbb_url"] = ""
    r["other_phones"] = "; ".join(x for x in r["other_phones"].split("; ") if x and x[1:4] not in ("420", "000"))
    d = re.sub(r"\D", "", r["owners_number"])[-10:]
    if d and d[:3] == "420":
        r["owners_number"] = r["owner_number_source"] = ""
    if d and (d[:3] in TOLL_FREE or d[3:6] == "555"):
        r["owners_number"] = r["owner_number_source"] = ""
    if r["owners_number"] and not r["owners_name"]:
        r["owner_name_status"] = "none"
    return r


def finish(rows, out, slug, a, credits=0):
    rows = [clean(r) for r in rows]
    if not a.no_reviews:
        need = [r for r in rows if not r["owners_name"] and r["place_id"]]
        if need:
            es = {r["place_id"]: set(norm_words(r["business_name"] + " " + r["city"])) for r in need}
            inf = reviews_infer([r["place_id"] for r in need], 30, 1.0, es)
            for r in need:
                x = inf.get(r["place_id"])
                if x:
                    r["owners_name"], r["owner_name_source"], r["owner_name_status"] = x["name"], "Google reviews (most-mentioned name)", "INFERRED"
                    r["owner_evidence"] = "%d weighted mentions: ...%s..." % (x["mentions"], x["quote"][:110])

    cols = ["business_name", "listed_phone", "owners_number", "owners_name", "website", "owner_name_status",
            "owner_name_source", "owner_number_source", "owner_evidence", "other_phones", "category", "city", "state",
            "reviews", "bbb_url", "maps_url"]
    with open(out / ("leads_%s.csv" % slug), "w", newline="") as f:
        w = csv.DictWriter(f, cols, extrasaction="ignore"); w.writeheader(); w.writerows(rows)
    (out / ("leads_%s.json" % slug)).write_text(json.dumps(rows, indent=1))
    n = lambda k: sum(1 for r in rows if r[k])
    print("DONE %s: %d businesses, owner names %d (verified %d, inferred %d), owner numbers %d, firecrawl credits %d" % (
        slug, len(rows), n("owners_name"), sum(r["owner_name_status"] == "verified" for r in rows),
        sum(r["owner_name_status"] == "INFERRED" for r in rows), n("owners_number"), credits))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--niche", default="remodeling contractor")
    ap.add_argument("--city", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--target", type=int, default=100, help="stop once this many owner numbers are found")
    ap.add_argument("--per-search", type=int, default=60)
    ap.add_argument("--max-reviews", type=int, default=150)
    ap.add_argument("--limit", type=int, default=0, help="enrich only the first N kept (testing)")
    ap.add_argument("--apify-usd", type=float, default=1.0)
    ap.add_argument("--fire-credits", type=int, default=300)
    ap.add_argument("--no-reviews", action="store_true")
    ap.add_argument("--terms", default="", help="comma-separated Maps search phrases (default: 10 remodeling phrases)")
    ap.add_argument("--maps-only", action="store_true", help="stop after saving the Maps results")
    ap.add_argument("--reprocess", action="store_true", help="re-run category filter and review-name inference on saved leads json")
    a = ap.parse_args()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^a-z]", "", a.city.lower().split(",")[0])

    mp = out / ("maps_%s.json" % slug)
    if mp.exists():
        places = json.loads(mp.read_text())
    else:
        places = stage_maps(a.niche, a.city, a.per_search, a.apify_usd, [t.strip() for t in a.terms.split(",")] if a.terms else None)
        mp.write_text(json.dumps(places))
    if a.maps_only:
        print("%s: saved %d places to %s" % (a.city, len(places), mp))
        return
    seen, kept, dropped = set(), [], collections.Counter()
    for p in places:
        pid = p.get("placeId") or p.get("url")
        if pid in seen:
            continue
        seen.add(pid)
        ok, why = keep_place(p, a.max_reviews)
        (kept.append(p) if ok else dropped.update([why.split(" ")[-1] if "reviews" in why else why]))
    print("%s: %d unique places, %d under %d reviews; dropped: %s" % (a.city, len(seen), len(kept), a.max_reviews, dict(dropped)), flush=True)
    if a.limit:
        kept = kept[:a.limit]

    if a.reprocess:
        saved = json.loads((out / ("leads_%s.json" % slug)).read_text())
        bypid = {(p.get("placeId") or p.get("url")): p for p in places}
        rows = []
        for r in saved:
            pl = bypid.get(r["place_id"]) or {}
            r["category"] = pl.get("categoryName", r.get("category", ""))
            if not r.get("state"):
                r["state"] = a.city.split(",")[-1].strip()
            if not keep_place(pl, a.max_reviews)[0]:
                continue
            mm = re.match(r"(\d+) weighted", r.get("owner_evidence", ""))
            weak = r["owner_name_status"] == "INFERRED" and (not mm or int(mm.group(1)) < 4 or r["owners_name"] in STOP)
            if weak or (r["owner_name_status"] == "INFERRED" and not a.no_reviews):
                r["owners_name"] = r["owner_name_source"] = r["owner_name_status"] = r["owner_evidence"] = ""
            rows.append(r)
        finish(rows, out, slug, a)
        return

    prev = []
    lj = out / ("leads_%s.json" % slug)
    if lj.exists():  # resume: keep earlier rows, only enrich places not done yet
        prev = json.loads(lj.read_text())
        done = {r["place_id"] for r in prev}
        kept = [p for p in kept if p.get("placeId") not in done]
        print("resuming: %d already done, %d left" % (len(prev), len(kept)), flush=True)
    if not a.reprocess and prev:
        for r in prev:
            r.setdefault("category", "")
    fire = Fire(a.fire_credits)
    rows, found = list(prev), sum(1 for r in prev if r["owners_number"])
    for i, p in enumerate(kept):
        if found >= a.target:
            break
        name, city, state = p.get("title", ""), p.get("city") or a.city.split(",")[0], p.get("state") or ""
        listed = (phones_in(p.get("phone") or p.get("phoneUnformatted") or "") or [""])[0]
        row = {"business_name": name, "listed_phone": listed, "owners_number": "", "owners_name": "",
               "website": p.get("website") or "", "city": city, "state": state, "reviews": p.get("reviewsCount", 0),
               "category": p.get("categoryName", ""), "owner_name_source": "", "owner_name_status": "", "owner_number_source": "", "owner_evidence": "",
               "bbb_url": "", "maps_url": p.get("url", ""), "place_id": p.get("placeId", ""), "other_phones": ""}
        try:
            b = bbb_lookup(fire, name, city, STATE_ABBR.get(state, state if len(state) == 2 else ""))
        except RuntimeError as e:
            print("stop:", e); break
        if b:
            row["bbb_url"] = b["url"]
            if b["owner"]:
                row["owners_name"], row["owner_name_source"], row["owner_name_status"] = b["owner"], "BBB", "verified"
                row["owner_evidence"] = b["management"][:160]
            bp = [x for x in b["phones"] + [m for m in b.get("main_phones", [])] if digits(x) != digits(listed)]
            if bp:
                row["owners_number"], row["owner_number_source"] = bp[0], "BBB profile (not the Maps listing; may be owner/other line)"
        w = website_lookup(row["website"], digits(listed), name)
        if w["owner"] and not row["owners_name"]:
            row["owners_name"], row["owner_name_source"], row["owner_name_status"] = w["owner"], "website", "verified"
            row["owner_evidence"] = w["owner_quote"][:160]
        known = {digits(listed), digits(row["owners_number"])}
        extra = [x for x in w["phones"] if digits(x) not in known]
        row["other_phones"] = "; ".join(extra[:3])
        if not row["owners_number"] and extra and w["owner"]:
            row["owners_number"], row["owner_number_source"] = extra[0], "website (not the Maps number; not confirmed as owner direct)"
        rows.append(row)
        found = sum(1 for r in rows if r["owners_number"])
        if found >= a.target:
            break
        print("[%d/%d] %-38s owner=%-20s num=%s (fc=%d)" % (i + 1, len(kept), name[:38], row["owners_name"] or "-", row["owners_number"] or "-", fire.used), flush=True)

    finish(rows, out, slug, a, fire.used)

if __name__ == "__main__":
    main()
