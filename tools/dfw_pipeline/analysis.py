"""Per-company research from scraped pages. Deterministic heuristics by default; an LLM analyzer plugs in behind
the same interface (free OpenRouter models only, mocked in tests). Every fact: value, source, as_of, or 'unknown'."""
import re

TAGS_ADS = [("google_ads", r"googleadservices|AW-\d+|gclid|Google Guaranteed|Local Services"),
            ("meta_pixel", r"fbq\(|facebook\.net/en_US/fbevents|connect\.facebook\.net"),
            ("google_analytics_tag", r"googletagmanager|gtag\(")]
CHAT = r"intercom|drift|tawk\.to|livechat|crisp\.chat|hubspot.*conversations|podium|birdeye|leadconnector|chat-widget"
SOCIAL = {"facebook": r"facebook\.com/", "instagram": r"instagram\.com/", "youtube": r"youtube\.com/",
          "linkedin": r"linkedin\.com/", "tiktok": r"tiktok\.com/", "houzz": r"houzz\.com/"}
SLOW_REPLY = re.compile(r"(never (?:called|returned|got back)|didn'?t (?:call|return|respond|answer)|no (?:call ?back|response|reply)|"
                        r"hard to reach|slow to (?:respond|reply)|waited (?:\w+ )?(?:weeks?|days?) (?:for|to hear)|ghosted)", re.I)
FAST_REPLY = re.compile(r"(responded (?:quickly|right away|same day)|called (?:me )?back (?:right away|same day|within)|quick to (?:respond|reply)|prompt response)", re.I)


def fact(value, source="", as_of="", found=True):
    return {"value": value, "status": "found" if found else "unknown", "source": source, "as_of": as_of}


def unknown(why=""):
    return {"value": None, "status": "unknown", "source": "", "as_of": "", "note": why}


class HeuristicAnalyzer:
    def __init__(self, cfg, today):
        self.cfg, self.today = cfg, today

    def analyze(self, lead, pages):
        """pages: {label: {url, markdown, html}}. Returns a dict of facts."""
        kw = self.cfg["keywords"]
        text = " ".join(p.get("markdown", "") for p in pages.values())
        html = " ".join(p.get("html", "") for p in pages.values())
        low = text.lower()
        home = next(iter(pages.values()), {})
        src = home.get("url", "")
        t = self.today
        out = {}
        has_pages = bool(text.strip() or html.strip())
        # services
        services = sorted({k for k in kw["include"] + ["roof", "deck", "flooring", "basement", "outdoor living", "windows", "painting"] if k in low})
        out["services"] = fact(services, src, t) if services else unknown("no service text found")
        # residential vs commercial
        res = sum(low.count(k) for k in kw["residential"])
        com = sum(low.count(k) for k in kw["commercial"])
        if not has_pages:
            out["segment"] = unknown("site not scraped")
        elif res == 0 and com == 0:
            out["segment"] = unknown("no signals")
        else:
            seg = "residential" if com == 0 or res >= 3 * com else "commercial" if res == 0 or com >= 3 * res else "mixed"
            out["segment"] = fact({"verdict": seg, "residential_hits": res, "commercial_hits": com}, src, t)
        # owner
        m = (re.search(r"(?:owner|founder|president)\s*[:\-–,]\s*([A-Z][a-z]+(?:\s[A-Z]\.?)?\s[A-Z][a-z]+)", text)
             or re.search(r"([A-Z][a-z]+(?:\s[A-Z]\.?)?\s[A-Z][a-z]+),?\s+(?:the\s+)?(?:owner|founder)\b", text)
             or re.search(r"(?:owned and operated by|founded by)\s+([A-Z][a-z]+(?:\s[A-Z]\.?)?\s[A-Z][a-z]+)", text))
        out["owner_name"] = fact(m.group(1), pages.get("about", {}).get("url", src), t) if m else unknown("not stated on scraped pages")
        # crew and volume
        m = re.search(r"(\d{1,3})\+?\s+(?:crew members?|employees|team members|technicians|craftsmen|carpenters)", low)
        out["crew_size"] = fact(int(m.group(1)), src, t) if m else unknown("no headcount stated")
        m = re.search(r"(\d{2,5})\+?\s+(?:projects?|homes?|remodels?|kitchens?)\s+(?:completed|built|remodeled|delivered)", low)
        out["jobs_completed"] = fact(int(m.group(1)), src, t) if m else unknown("no job count stated")
        m = re.search(r"(?:since|established|est\.?)\s+((?:19|20)\d\d)", low) or re.search(r"(\d{1,2})\+?\s+years", low)
        if m:
            v = int(m.group(1))
            years = self.today_year() - v if v > 1900 else v
            out["years_in_business"] = fact(years, src, t)
        else:
            out["years_in_business"] = unknown("not stated")
        # reviews
        rc, rt = lead.get("review_count"), lead.get("rating")
        out["reviews"] = fact({"count": rc, "rating": rt}, "listing", t) if rc is not None else unknown("no listing data")
        out["review_velocity"] = self.velocity(lead)
        out["review_reply_evidence"] = self.reply_evidence(lead)
        # ads
        ads = [name for name, pat in TAGS_ADS[:2] if re.search(pat, html, re.I)]
        out["ad_signals"] = (fact({"ads": ads, "analytics_only": False}, src, t) if ads else
                             fact({"ads": [], "analytics_only": bool(re.search(TAGS_ADS[2][1], html, re.I))}, src, t)) if html.strip() else unknown("site not scraped")
        # lead handling
        if html.strip():
            has_form = bool(re.search(r"<form\b", html, re.I))
            tel = bool(re.search(r'href="tel:', html, re.I))
            chat = bool(re.search(CHAT, html, re.I))
            out["lead_handling"] = fact({"contact_form": has_form, "click_to_call": tel, "live_chat": chat}, src, t)
        else:
            out["lead_handling"] = unknown("site not scraped")
        out["speed_to_reply"] = self.speed_to_reply(lead)
        # social
        soc = {k: bool(re.search(p, html + " " + text, re.I)) for k, p in SOCIAL.items()}
        out["social"] = fact(soc, src, t) if has_pages else unknown("site not scraped")
        return out

    def today_year(self):
        return int(self.today[:4])

    def velocity(self, lead):
        rv = lead.get("reviews") or []
        dates = sorted(r["date"] for r in rv if r.get("date"))
        if len(dates) < 2:
            return unknown("fewer than 2 dated reviews")
        from datetime import date
        y = lambda s: date.fromisoformat(s)
        span_days = max(30, (y(self.today) - y(dates[0])).days)
        per_month = round(len(dates) / (span_days / 30.0), 1)
        return fact({"per_month": per_month, "dated_reviews": len(dates), "since": dates[0]}, "listing sample", self.today)

    def reply_evidence(self, lead):
        rv = lead.get("reviews") or []
        if not rv:
            return unknown("no review text")
        replied = sum(1 for r in rv if r.get("owner_reply"))
        return fact({"sampled": len(rv), "owner_replied": replied}, "listing sample", self.today)

    def speed_to_reply(self, lead):
        """Public evidence only (review text). Never contacts the business."""
        rv = lead.get("reviews") or []
        if not rv:
            return unknown("no public review text; not tested, no one was contacted")
        slow = [r["text"][:140] for r in rv if SLOW_REPLY.search(r.get("text", ""))]
        fast = [r["text"][:140] for r in rv if FAST_REPLY.search(r.get("text", ""))]
        if not slow and not fast:
            return unknown("reviews do not mention reply speed")
        return fact({"slow_mentions": len(slow), "fast_mentions": len(fast), "slow_examples": slow[:2]}, "listing sample", self.today)


def is_commercial_only(facts):
    seg = facts.get("segment", {})
    return seg.get("status") == "found" and seg["value"]["verdict"] == "commercial"
