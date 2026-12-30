"""Normalisation and dedupe. A business found as https://www.example.test and example.test/ is one lead."""
import re
from urllib.parse import urlparse

AGGREGATORS = {
    "yelp.com", "facebook.com", "instagram.com", "angi.com", "angieslist.com", "homeadvisor.com",
    "houzz.com", "thumbtack.com", "bbb.org", "google.com", "mapquest.com", "yellowpages.com",
    "nextdoor.com", "linkedin.com", "youtube.com", "porch.com", "buildzoom.com", "manta.com",
}
NAME_STOP = {"llc", "inc", "incorporated", "co", "corp", "corporation", "company", "ltd", "the", "pllc", "lp"}
STREET = {"street": "st", "avenue": "ave", "boulevard": "blvd", "drive": "dr", "road": "rd", "lane": "ln",
          "court": "ct", "highway": "hwy", "parkway": "pkwy", "suite": "", "ste": "", "unit": "", "north": "n",
          "south": "s", "east": "e", "west": "w"}


def norm_domain(url):
    if not url:
        return ""
    u = url.strip().lower()
    if "://" not in u:
        u = "http://" + u
    host = urlparse(u).hostname or ""
    host = host.rstrip(".")
    if host.startswith("www."):
        host = host[4:]
    return host


def is_aggregator(domain):
    return any(domain == a or domain.endswith("." + a) for a in AGGREGATORS)


def norm_name(name):
    s = (name or "").lower().replace("'", "").replace("&", " and ")
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return " ".join(w for w in s.split() if w not in NAME_STOP)


def norm_addr(addr):
    s = re.sub(r"[^a-z0-9 ]+", " ", (addr or "").lower())
    s = re.sub(r"\b(?:suite|ste|unit|apt|#)\s*\w+\b", " ", s)
    words = [STREET.get(w, w) for w in s.split()]
    return " ".join(w for w in words if w)


def norm_phone(p):
    d = re.sub(r"\D", "", p or "")
    if len(d) == 11 and d.startswith("1"):
        d = d[1:]
    return d if len(d) == 10 else ""


def keys_for(rec):
    """Identity keys for one listing record. Records sharing any key are one business."""
    keys = []
    if rec.get("place_id"):
        keys.append(("place", rec["place_id"]))
    d = norm_domain(rec.get("website", ""))
    if d and not is_aggregator(d):
        keys.append(("domain", d))
    n, a = norm_name(rec.get("name", "")), norm_addr(rec.get("address", ""))
    if n and a:
        keys.append(("nameaddr", n + "|" + a))
    return keys


def dedupe(records):
    """Union-find over identity keys. Returns merged leads; each keeps every source and alias seen."""
    parent = list(range(len(records)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    seen = {}
    for i, r in enumerate(records):
        for k in keys_for(r):
            if k in seen:
                parent[find(i)] = find(seen[k])
            else:
                seen[k] = i
    groups = {}
    for i, r in enumerate(records):
        groups.setdefault(find(i), []).append(r)
    out = []
    for grp in groups.values():
        lead = {"sources": [], "aliases": []}
        for r in grp:
            for f in ("place_id", "name", "address", "city", "state", "phone", "website", "category",
                      "rating", "review_count", "description", "reviews"):
                if r.get(f) not in (None, "") and lead.get(f) in (None, ""):
                    lead[f] = r[f]
            lead["sources"].append({"source": r.get("source", "unknown"), "url": r.get("source_url", ""),
                                    "found_at": r.get("found_at", "")})
            for alias in (r.get("website"), r.get("name")):
                if alias and alias not in lead["aliases"]:
                    lead["aliases"].append(alias)
        lead["domain"] = norm_domain(lead.get("website", ""))
        if is_aggregator(lead["domain"]):
            lead["domain"] = ""
        lead["synthetic"] = any(r.get("synthetic") for r in grp)
        out.append(lead)
    return out
