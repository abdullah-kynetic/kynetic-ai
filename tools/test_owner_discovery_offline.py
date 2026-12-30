"""Offline tests for the owner discovery and enrichment tools (KOS-142).

Covers bbb_enrich, bbb_search_first, maps_owner_scraper, site_owner_pass, site_contacts_pass, site_js_pass,
treg_owner_cascade and treg_phone_cascade. Everything is synthetic.

Safety model:
  * Only dummy keys are used (DUMMY_KEYS). Real env values are overridden for every test.
  * socket.connect, getaddrinfo, create_connection and urllib.request.urlopen are replaced by a guard that records
    the attempt and raises. Several tools swallow exceptions, so a raise alone would hide a leak: an autouse fixture
    fails the test afterwards if the guard recorded anything, unless the test passes through `expect_blocked`.
  * time.sleep is a no-op, so retry back-off does not slow the run.
  * The tools are only imported while the guard and dummy keys are active.

Run:  python -m pytest tools/test_owner_discovery_offline.py -q
"""
import contextlib
import csv
import io
import json
import os
import socket
import sys
import time
import types
import urllib.error
import urllib.request
from pathlib import Path
from unittest import mock

import pytest

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))

DUMMY_KEYS = {
    "FIRECRAWL_API_KEY": "dummy-firecrawl-key",
    "APIFY_API_TOKEN": "dummy-apify-token",
    "TREG_API_KEY_BLITZ": "dummy-treg-key",
}
NET_ATTEMPTS = []


def _blocked(*args, **kwargs):
    NET_ATTEMPTS.append(repr(args)[:120])
    raise OSError("offline test: network is blocked")


@contextlib.contextmanager
def network_blocked():
    with mock.patch.object(socket.socket, "connect", _blocked), \
         mock.patch.object(socket, "create_connection", _blocked), \
         mock.patch.object(socket, "getaddrinfo", _blocked), \
         mock.patch.object(urllib.request, "urlopen", _blocked):
        yield


# Import the tools only with the guard and dummy keys active.
with network_blocked(), mock.patch.dict(os.environ, DUMMY_KEYS):
    import maps_owner_scraper as m
    import bbb_enrich
    import bbb_search_first as bsf
    import site_owner_pass as sop
    import site_contacts_pass as scp
    import site_js_pass as sjp
    import treg_owner_cascade as toc
    import treg_phone_cascade as tpc
assert not NET_ATTEMPTS, "importing the tools touched the network"


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    for k, v in DUMMY_KEYS.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(time, "sleep", lambda s: None)
    monkeypatch.setattr(bsf, "KEY", DUMMY_KEYS["FIRECRAWL_API_KEY"])
    monkeypatch.setattr(toc, "KEY", DUMMY_KEYS["TREG_API_KEY_BLITZ"])
    monkeypatch.setattr(tpc, "KEY", DUMMY_KEYS["TREG_API_KEY_BLITZ"])
    monkeypatch.setattr(toc, "spent", 0.0)
    monkeypatch.setattr(tpc, "spent", 0.0)
    monkeypatch.setattr(tpc, "RAW", [])
    monkeypatch.setattr(m, "fetch", m.fetch)          # snapshot, so site_js_pass.work() cannot leak its override
    monkeypatch.setattr(sjp, "_pw", None); monkeypatch.setattr(sjp, "_browser", None); monkeypatch.setattr(sjp, "_ctx", None)
    NET_ATTEMPTS.clear()
    with network_blocked():
        yield
    leaked = list(NET_ATTEMPTS)
    NET_ATTEMPTS.clear()
    assert not leaked, "unmocked network call(s): %s" % leaked


@pytest.fixture
def expect_blocked():
    """For tests that deliberately hit the guard: returns the attempts and clears them so the autouse check passes."""
    class Box:
        def take(self):
            got = list(NET_ATTEMPTS); NET_ATTEMPTS.clear(); return got
    return Box()


# ---------------------------------------------------------------- helpers
def write_csv(path, rows, cols=None):
    cols = cols or list(rows[0].keys())
    with open(path, "w", newline="") as f:
        w = csv.DictWriter(f, cols); w.writeheader(); w.writerows(rows)


def read_csv(path):
    return list(csv.DictReader(open(path)))


def run_main(mod, argv):
    out = io.StringIO()
    with mock.patch.object(sys, "argv", ["tool.py"] + [str(a) for a in argv]), contextlib.redirect_stdout(out):
        mod.main()
    return out.getvalue()


def bbb_markdown(name, owner_line, main_phone="404-777-0100", other="404-777-0199"):
    return ("# %s\n\n[Visit Website](https://examplekitchen.test/)\n\n[Call](tel:+1-%s)\n\n**Business Management:**\n\n%s\n\n"
            "Business Details\n\nAdditional Phone Numbers\n\n[Phone](tel:+1-%s)\n") % (name, main_phone, owner_line, other)


EXAMPLE_URL = "https://www.bbb.org/us/ga/atlanta/profile/kitchen-remodeling/example-kitchen-co-0443-9001"
ROOF_URL = "https://www.bbb.org/us/ga/atlanta/profile/roofing-contractors/example-roofing-llc-0443-9002"


def fire_item(url, md):
    return {"url": url, "markdown": md, "title": "x"}


# ================================================================ maps_owner_scraper
class TestMapsOwnerScraper:
    def test_keep_place_filters(self):
        ok = {"title": "Example Kitchen Co", "state": "GA", "categoryName": "Kitchen remodeler", "reviewsCount": 40}
        assert m.keep_place(ok, 150) == (True, "")
        assert m.keep_place(dict(ok, state="FL"), 150) == (False, "blocked state")
        assert m.keep_place(dict(ok, state="OK"), 150) == (False, "blocked state")
        assert m.keep_place(dict(ok, title="AM-1 Roofing"), 150) == (False, "do-not-call list")
        assert m.keep_place(dict(ok, title="Home Depot Pro"), 150) == (False, "chain")
        assert m.keep_place(dict(ok, reviewsCount=151), 150)[0] is False
        assert m.keep_place(dict(ok, permanentlyClosed=True), 150) == (False, "closed")
        assert m.keep_place(dict(ok, categoryName="Roofing supplier"), 150)[0] is False

    @pytest.mark.xfail(strict=True, reason="DEFECT D1: keep_place keeps 'Roofing contractor' because the category "
                       "allow-list matches the word 'contractor'. The tool is meant for remodelers.")
    def test_keep_place_drops_roofing_contractor(self):
        roof = {"title": "Example Roofing LLC", "state": "GA", "categoryName": "Roofing contractor", "reviewsCount": 10}
        assert m.keep_place(roof, 150)[0] is False

    def test_phones_and_digits(self):
        assert m.phones_in("Call (404) 777-0100 or 404.777.0101; again 404-777-0100") == ["(404) 777-0100", "(404) 777-0101"]
        assert m.digits("+1 (404) 777-0100") == "4047770100"

    def test_good_name(self):
        assert m.good_name("Jane Example")
        assert not m.good_name("Our Team")
        assert not m.good_name("Jane")
        assert not m.good_name("Example Kitchen", biz_words={"example", "kitchen"})

    def test_jsonld_people(self):
        html = '<script type="application/ld+json">{"@type":"LocalBusiness","founder":{"name":"Jane Example"}}</script>'
        assert ("Jane Example", "schema.org founder") in m.jsonld_people(html)
        assert m.jsonld_people('<script type="application/ld+json">{bad json</script>') == []

    def test_http_json_uses_urlopen_guard(self, expect_blocked):
        with pytest.raises(OSError):
            m.http_json("https://api.example.test/x", {"a": 1})
        assert len(expect_blocked.take()) == 1

    def test_fire_search_uses_dummy_key_and_counts_credits(self, monkeypatch):
        seen = []
        def fake(url, body=None, headers=None, timeout=300):
            seen.append((url, headers)); return {"creditsUsed": 3, "data": {"web": [
                fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}}
        monkeypatch.setattr(m, "http_json", fake)
        fire = m.Fire(10)
        b = m.bbb_lookup(fire, "Example Kitchen Co", "Atlanta", "GA")
        assert b["owner"] == "Jane Example" and b["role"] == "Owner"
        assert b["phones"] == ["(404) 777-0199"]
        assert fire.used == 3
        assert seen[0][0].endswith("/search") and seen[0][1]["Authorization"] == "Bearer dummy-firecrawl-key"

    def test_bbb_lookup_ignores_other_state_and_unrelated_profiles(self, monkeypatch):
        tx = "https://www.bbb.org/us/tx/dallas/profile/kitchen-remodeling/example-kitchen-co-0443-1"
        other = "https://www.bbb.org/us/ga/atlanta/profile/kitchen-remodeling/totally-different-biz-0443-2"
        monkeypatch.setattr(m, "http_json", lambda *a, **k: {"creditsUsed": 3, "data": {"web": [
            fire_item(tx, bbb_markdown("Example Kitchen Co", "Jane Example, Owner")),
            fire_item(other, bbb_markdown("Other", "Bob Other, Owner"))]}})
        assert m.bbb_lookup(m.Fire(10), "Example Kitchen Co", "Atlanta", "GA") == {}

    def test_fire_cap_raises_before_request(self, monkeypatch):
        calls = []
        monkeypatch.setattr(m, "http_json", lambda *a, **k: calls.append(1) or {})
        fire = m.Fire(3); fire.used = 3
        with pytest.raises(RuntimeError):
            m.bbb_lookup(fire, "Example Kitchen Co", "Atlanta", "GA")
        assert calls == []

    def test_bbb_lookup_retries_429_then_gives_up_on_other_error(self, monkeypatch):
        n = {"c": 0}
        def fake(*a, **k):
            n["c"] += 1
            raise urllib.error.HTTPError("u", 429 if n["c"] < 3 else 500, "x", {}, io.BytesIO(b""))
        monkeypatch.setattr(m, "http_json", fake)
        assert m.bbb_lookup(m.Fire(10), "Example Kitchen Co", "Atlanta", "GA") == {}
        assert n["c"] == 3

    def test_apify_run_uses_dummy_token_and_retries(self, monkeypatch):
        urls = []
        def fake(url, payload, *a, **k):
            urls.append(url)
            if len(urls) == 1:
                raise urllib.error.HTTPError(url, 429, "slow", {}, io.BytesIO(b"slow"))
            return [{"title": "Example Kitchen Co"}]
        monkeypatch.setattr(m, "http_json", fake)
        assert m.apify_run("compass~crawler-google-places", {}, 1.0) == [{"title": "Example Kitchen Co"}]
        assert "token=dummy-apify-token" in urls[0] and "maxTotalChargeUsd=1.0" in urls[0]

    def test_apify_run_hard_error(self, monkeypatch):
        def fake(url, *a, **k):
            raise urllib.error.HTTPError(url, 401, "no", {}, io.BytesIO(b"bad token"))
        monkeypatch.setattr(m, "http_json", fake)
        with pytest.raises(RuntimeError, match="apify 401"):
            m.apify_run("x", {}, 1.0)

    def test_fetch_swallows_blocked_network(self, expect_blocked):
        assert m.fetch("http://examplekitchen.test/") == ""
        assert len(expect_blocked.take()) == 1

    def test_website_lookup_finds_owner_and_other_phone(self, monkeypatch):
        pages = {
            "http://examplekitchen.test": '<a href="/about">About</a><a href="tel:4045550100">call</a>',
            "http://examplekitchen.test/about": "<p>Jane Rivers, Owner. Call 404-777-0123 direct</p>",
        }
        monkeypatch.setattr(m, "fetch", lambda u, timeout=15: pages.get(u.rstrip("/"), ""))
        w = m.website_lookup("examplekitchen.test", "4045550100", "Example Kitchen Co")
        assert w["owner"] == "Jane Rivers"
        assert "(404) 777-0123" in w["phones"]
        # a person whose surname equals a business word is rejected (biz_words filter), documented as note N6
        pages["http://examplekitchen.test/about"] = "<p>Jane Example, Owner.</p>"
        assert m.website_lookup("examplekitchen.test", "4045550100", "Example Kitchen Co")["owner"] == ""

    def test_555_exchange_numbers_are_dropped_as_fake(self, monkeypatch):
        pages = {"http://examplekitchen.test": "<p>Jane Rivers, Owner. Call 404-555-0123</p>"}
        monkeypatch.setattr(m, "fetch", lambda u, timeout=15: pages.get(u.rstrip("/"), ""))
        assert m.website_lookup("examplekitchen.test", "", "Example Kitchen Co")["phones"] == []

    def test_clean_drops_cross_state_bbb_and_tollfree(self):
        r = {"owners_name": "Bob Other", "owner_name_status": "verified", "owner_name_source": "BBB", "owner_evidence": "x",
             "bbb_url": "https://www.bbb.org/us/tx/dallas/profile/a/b", "state": "GA", "owners_number": "(800) 777-0100",
             "owner_number_source": "BBB profile", "other_phones": ""}
        out = m.clean(r)
        assert out["owners_name"] == "" and out["bbb_url"] == "" and out["owners_number"] == ""

    def test_reviews_infer_needs_four_weighted_mentions(self, monkeypatch):
        reviews = [{"text": "Jason the owner did great work"}, {"text": "Jason and his crew were great"},
                   {"text": "Would hire Jason again"}]
        monkeypatch.setattr(m, "apify_run", lambda *a, **k: [{"placeId": "p1", "reviews": reviews}])
        assert m.reviews_infer(["p1"], 30, 1.0)["p1"]["name"] == "Jason"
        monkeypatch.setattr(m, "apify_run", lambda *a, **k: [{"placeId": "p1", "reviews": reviews[:1]}])
        assert m.reviews_infer(["p1"], 30, 1.0) == {}

    def test_main_stops_at_firecrawl_credit_cap(self, tmp_path, monkeypatch):
        """Atlanta pipeline end to end with a fake Firecrawl: cap of 3 credits allows exactly one BBB search."""
        places = [
            {"title": "Example Kitchen Co", "placeId": "p1", "city": "Atlanta", "state": "GA", "phone": "(404) 777-0100",
             "categoryName": "Kitchen remodeler", "reviewsCount": 40, "website": ""},
            {"title": "Example Bath Co", "placeId": "p2", "city": "Atlanta", "state": "GA", "phone": "(404) 777-0101",
             "categoryName": "Bathroom remodeler", "reviewsCount": 30, "website": ""},
            {"title": "AM-1 Roofing", "placeId": "p3", "city": "Atlanta", "state": "GA", "phone": "(404) 777-0102",
             "categoryName": "Roofing contractor", "reviewsCount": 5, "website": ""},
        ]
        out = tmp_path / "out"; out.mkdir()
        (out / "maps_atlanta.json").write_text(json.dumps(places))
        calls = []
        def fake(url, body=None, headers=None, timeout=300):
            calls.append(body["query"]); return {"creditsUsed": 3, "data": {"web": [
                fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}}
        monkeypatch.setattr(m, "http_json", fake)
        text = run_main(m, ["--city", "Atlanta, GA", "--out", out, "--no-reviews", "--fire-credits", "3"])
        assert len(calls) == 1, "second search must not run once the 3-credit cap is spent"
        assert "stop: firecrawl credit cap" in text
        rows = read_csv(out / "leads_atlanta.csv")
        assert [r["business_name"] for r in rows] == ["Example Kitchen Co"]
        assert rows[0]["owners_name"] == "Jane Example" and rows[0]["owner_name_source"] == "BBB"
        assert rows[0]["owners_number"] == "(404) 777-0199"
        assert "AM-1 Roofing" not in text and all("Roofing" not in r["business_name"] for r in rows)


# ================================================================ bbb_enrich
class TestBbbEnrich:
    def _rows(self):
        base = {"owners_name": "", "city": "Atlanta", "listed_phone": "(404) 777-0100", "owners_number": "", "website": "",
                "owner_name_source": "", "owner_name_status": "", "owner_number_source": "", "owner_evidence": ""}
        return [dict(base, business_name="Example Kitchen Co", reviews=50),
                dict(base, business_name="Example Bath Co", reviews=20),
                dict(base, business_name="Already Owned Co", reviews=99, owners_name="Sam Owned")]

    def test_fills_owner_and_stops_at_credit_budget(self, tmp_path, monkeypatch):
        site = tmp_path / "site.json"; site.write_text(json.dumps(self._rows()))
        calls = []
        def fake(url, body=None, headers=None, timeout=300):
            calls.append(body["query"]); return {"creditsUsed": 3, "data": {"web": [
                fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}}
        monkeypatch.setattr(m, "http_json", fake)
        text = run_main(bbb_enrich, [site, tmp_path / "maps.json", tmp_path / "out", "--credits", "3", "--workers", "1"])
        assert len(calls) == 1 and calls[0].startswith("Example Kitchen Co"), "busiest no-owner row first, then budget stop"
        rows = {r["business_name"]: r for r in read_csv(tmp_path / "out.csv")}
        k = rows["Example Kitchen Co"]
        assert k["owners_name"] == "Jane Example" and k["owner_name_source"] == "BBB" and k["owner_name_status"] == "verified"
        assert k["owners_number"] == "(404) 777-0199" and k["owner_number_source"].startswith("BBB profile")
        assert rows["Example Bath Co"]["owners_name"] == ""
        assert rows["Already Owned Co"]["owners_name"] == "Sam Owned"
        assert "firecrawl credits 3" in text

    def test_uses_maps_number_when_bbb_has_no_other_phone(self, tmp_path, monkeypatch):
        md = "# Example Kitchen Co\n\n**Business Management:**\n\nJane Example, Owner\n"
        site = tmp_path / "site.json"; site.write_text(json.dumps(self._rows()[:1]))
        monkeypatch.setattr(m, "http_json", lambda *a, **k: {"creditsUsed": 3, "data": {"web": [fire_item(EXAMPLE_URL, md)]}})
        run_main(bbb_enrich, [site, tmp_path / "maps.json", tmp_path / "o", "--credits", "30", "--workers", "1"])
        r = read_csv(tmp_path / "o.csv")[0]
        assert r["owners_number"] == "(404) 777-0100" and r["owner_number_source"].startswith("same as Maps")

    def test_wrong_state_profile_ignored(self, tmp_path, monkeypatch):
        site = tmp_path / "site.json"; site.write_text(json.dumps(self._rows()[:1]))
        tx = "https://www.bbb.org/us/tx/dallas/profile/kitchen-remodeling/example-kitchen-co-0443-1"
        monkeypatch.setattr(m, "http_json", lambda *a, **k: {"creditsUsed": 3, "data": {"web": [
            fire_item(tx, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}})
        run_main(bbb_enrich, [site, tmp_path / "maps.json", tmp_path / "o", "--credits", "30", "--workers", "1"])
        assert read_csv(tmp_path / "o.csv")[0]["owners_name"] == ""

    def test_default_metro_state_is_ga_so_non_ga_rows_find_nothing(self, tmp_path, monkeypatch):
        """Characterisation (see doc, note N3): the --metro-state default is GA, so a Dallas run without the flag misses."""
        rows = self._rows()[:1]; rows[0]["city"] = "Dallas"
        site = tmp_path / "site.json"; site.write_text(json.dumps(rows))
        tx = "https://www.bbb.org/us/tx/dallas/profile/kitchen-remodeling/example-kitchen-co-0443-1"
        monkeypatch.setattr(m, "http_json", lambda *a, **k: {"creditsUsed": 3, "data": {"web": [
            fire_item(tx, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}})
        run_main(bbb_enrich, [site, tmp_path / "maps.json", tmp_path / "a", "--credits", "30", "--workers", "1"])
        assert read_csv(tmp_path / "a.csv")[0]["owners_name"] == ""
        run_main(bbb_enrich, [site, tmp_path / "maps.json", tmp_path / "b", "--credits", "30", "--workers", "1", "--metro-state", "TX"])
        assert read_csv(tmp_path / "b.csv")[0]["owners_name"] == "Jane Example"


# ================================================================ bbb_search_first
MASTER_COLS = ["business_name", "listed_phone", "owners_number", "owners_name", "website", "city", "category", "bbb_url",
               "owner_name_source", "owner_name_status", "owner_number_source", "owner_evidence", "other_phones",
               "treg_owner_name"]


class TestBbbSearchFirst:
    def test_parse_filters(self):
        ok, why = bsf.parse(fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner")))
        assert why == "" and ok["owner"] == "Jane Example" and ok["role"] == "Owner" and ok["city"] == "Atlanta"
        assert ok["addl"] == ["(404) 777-0199"] and ok["main"] == ["(404) 777-0100"]
        assert bsf.parse(fire_item(ROOF_URL, bbb_markdown("Example Roofing LLC", "Rob Roof, Owner")))[0] is None
        macon = "https://www.bbb.org/us/ga/macon/profile/kitchen-remodeling/x-0443-1"
        assert bsf.parse(fire_item(macon, "# X"))[1] == "outside metro/not GA profile"
        tx = "https://www.bbb.org/us/tx/atlanta/profile/kitchen-remodeling/x-0443-1"
        assert bsf.parse(fire_item(tx, "# X"))[0] is None
        none_owner = bsf.parse(fire_item(EXAMPLE_URL, "# Example Kitchen Co\n\n**Business Management:**\n\nJust A Company"))[0]
        assert none_owner["owner"] == ""

    def test_queries_are_unique_and_atlanta_only(self):
        qs = bsf.queries()
        assert len(qs) == len(set(qs)) and all(" GA " in q + " " for q in qs)

    def _master(self, tmp_path, rows=None):
        rows = rows if rows is not None else [{c: "" for c in MASTER_COLS} | {"business_name": "Seed Co"}]
        master = tmp_path / "master.csv"; write_csv(master, rows, MASTER_COLS)
        log = tmp_path / "log.csv"
        return master, log

    def test_adds_example_kitchen_row_filters_roofing_and_stops_at_budget(self, tmp_path, monkeypatch):
        master, log = self._master(tmp_path)
        calls = []
        def fake_search(q, limit):
            calls.append(q)
            return {"creditsUsed": 10, "data": {"web": [
                fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner")),
                fire_item(ROOF_URL, bbb_markdown("Example Roofing LLC", "Rob Roof, Owner")),
                fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}}   # duplicate profile
        monkeypatch.setattr(bsf, "search", fake_search)
        text = run_main(bsf, [master, log, "--credits", "30"])
        assert len(calls) == 1, "30 credit budget: first query ok (0+22<=30), second would need 32 so it stops"
        rows = read_csv(master)
        names = [r["business_name"] for r in rows]
        assert names == ["Seed Co", "Example Kitchen Co"]
        new = rows[1]
        assert new["owners_name"] == "Jane Example" and new["city"] == "Atlanta" and new["owner_name_status"] == "verified"
        assert new["owners_number"] == "(404) 777-0199" and new["category"] == "BBB: kitchen-remodeling"
        assert "Roofing" not in " ".join(names)
        assert "DONE credits 10, new businesses 1" in text
        lg = read_csv(log)
        assert len(lg) == 1 and lg[0]["new_businesses"] == "1" and lg[0]["credits"] == "10"

    def test_budget_below_22_makes_no_calls(self, tmp_path, monkeypatch):
        master, log = self._master(tmp_path)
        calls = []
        monkeypatch.setattr(bsf, "search", lambda q, l: calls.append(q) or {})
        run_main(bsf, [master, log, "--credits", "21"])
        assert calls == []

    def test_fills_owner_on_existing_row_but_never_overwrites(self, tmp_path, monkeypatch):
        blank = {c: "" for c in MASTER_COLS} | {"business_name": "Example Kitchen Co!"}
        owned = {c: "" for c in MASTER_COLS} | {"business_name": "Example Bath Co", "owners_name": "Sam Owned",
                                                  "bbb_url": EXAMPLE_URL.replace("kitchen-remodeling", "bathroom-remodeling")}
        master, log = self._master(tmp_path, [blank, owned])
        monkeypatch.setattr(bsf, "search", lambda q, l: {"creditsUsed": 10, "data": {"web": [
            fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}})
        run_main(bsf, [master, log, "--credits", "30"])
        rows = {r["business_name"]: r for r in read_csv(master)}
        assert rows["Example Kitchen Co!"]["owners_name"] == "Jane Example"
        assert rows["Example Kitchen Co!"]["owner_name_source"] == "BBB (search-first)"
        assert rows["Example Bath Co"]["owners_name"] == "Sam Owned"
        assert len(rows) == 2

    def test_search_error_is_logged_not_fatal(self, tmp_path, monkeypatch):
        master, log = self._master(tmp_path)
        monkeypatch.setattr(bsf, "search", lambda q, l: {"_error": 500})
        run_main(bsf, [master, log, "--credits", "50"])
        lg = read_csv(log)
        assert lg and all(r["results"] == "error 500" for r in lg)
        assert len(lg) == 2 or len(lg) > 0  # errors do not use credits, loop runs until queries run out
        # defect D2 (see doc): errors never add to `used`, so a persistent outage walks the whole query list.
        assert len(lg) == len(bsf.queries())

    def test_search_function_uses_dummy_key_and_handles_http_error(self, monkeypatch):
        seen = {}
        class Resp:
            def read(self): return json.dumps({"creditsUsed": 7, "data": {"web": []}}).encode()
            def __enter__(self): return self
            def __exit__(self, *a): return False
        def fake_urlopen(req, timeout=0):
            seen["auth"] = req.get_header("Authorization"); seen["body"] = json.loads(req.data)
            return io.BytesIO(json.dumps({"creditsUsed": 7, "data": {"web": []}}).encode())
        monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
        assert bsf.search("q", 10)["creditsUsed"] == 7
        assert seen["auth"] == "Bearer dummy-firecrawl-key" and seen["body"]["includeDomains"] == ["bbb.org"]
        def raise_500(req, timeout=0):
            raise urllib.error.HTTPError("u", 500, "x", {}, io.BytesIO(b""))
        monkeypatch.setattr(urllib.request, "urlopen", raise_500)
        assert bsf.search("q", 10) == {"_error": 500}
        def raise_429(req, timeout=0):
            raise urllib.error.HTTPError("u", 429, "x", {}, io.BytesIO(b""))
        monkeypatch.setattr(urllib.request, "urlopen", raise_429)
        assert bsf.search("q", 10) == {"_error": 429}

    def test_search_blocked_network_returns_error_dict(self, expect_blocked):
        r = bsf.search("q", 10)
        assert "_error" in r and len(expect_blocked.take()) == 1

    def test_master_without_treg_column_crashes_on_existing_row_match(self, tmp_path, monkeypatch):
        """DEFECT D3: bbb_search_first reads hit['treg_owner_name'] with no default, so a master CSV that has not
        been through treg_owner_cascade raises KeyError as soon as a search result matches an existing row."""
        cols = [c for c in MASTER_COLS if c != "treg_owner_name"]
        master = tmp_path / "m.csv"
        write_csv(master, [{c: "" for c in cols} | {"business_name": "Example Kitchen Co"}], cols)
        monkeypatch.setattr(bsf, "search", lambda q, l: {"creditsUsed": 10, "data": {"web": [
            fire_item(EXAMPLE_URL, bbb_markdown("Example Kitchen Co", "Jane Example, Owner"))]}})
        with pytest.raises(KeyError):
            run_main(bsf, [master, tmp_path / "l.csv", "--credits", "30"])


# ================================================================ site_owner_pass
class TestSiteOwnerPass:
    def test_owner_found_uses_extra_phone_else_maps_number(self, monkeypatch):
        monkeypatch.setattr(m, "website_lookup", lambda site, d, name: {"owner": "Jane Example", "owner_quote": "q",
                                                                      "phones": ["(404) 777-0123"], "pages": []})
        p = {"title": "Example Kitchen Co", "phone": "(404) 777-0100", "website": "examplekitchen.test", "city": "Atlanta",
             "state": "GA", "categoryName": "Kitchen remodeler", "reviewsCount": 3, "placeId": "p1"}
        r = sop.one(p)
        assert r["owners_name"] == "Jane Example" and r["owners_number"] == "(404) 777-0123"
        monkeypatch.setattr(m, "website_lookup", lambda *a: {"owner": "Jane Example", "owner_quote": "", "phones": [], "pages": []})
        r = sop.one(p)
        assert r["owners_number"] == "(404) 777-0100" and r["owner_number_source"].startswith("same as Maps")

    def test_no_website_makes_no_lookup(self, monkeypatch):
        monkeypatch.setattr(m, "website_lookup", lambda *a: pytest.fail("lookup must not run without a website"))
        r = sop.one({"title": "Example Kitchen Co", "phone": "(404) 777-0100"})
        assert r["owners_name"] == "" and r["website"] == ""

    def test_main_filters_roofing_supplier_and_blocked_state(self, tmp_path, monkeypatch):
        places = [
            {"title": "Example Kitchen Co", "phone": "(404) 777-0100", "website": "examplekitchen.test", "city": "Atlanta",
             "state": "GA", "categoryName": "Kitchen remodeler", "reviewsCount": 3, "placeId": "p1"},
            {"title": "Example Roofing Supply", "phone": "(404) 777-0111", "website": "roofsupply.test", "city": "Atlanta",
             "state": "GA", "categoryName": "Roofing supplier", "reviewsCount": 3, "placeId": "p2"},
            {"title": "Example Miami Remodel", "phone": "(305) 777-0112", "website": "miami.test", "city": "Miami",
             "state": "FL", "categoryName": "Remodeler contractor", "reviewsCount": 3, "placeId": "p3"},
        ]
        src = tmp_path / "maps.json"; src.write_text(json.dumps(places))
        looked = []
        def fake_lookup(site, d, name):
            looked.append(site); return {"owner": "Jane Example", "owner_quote": "Jane Example, Owner", "phones": [], "pages": []}
        monkeypatch.setattr(m, "website_lookup", fake_lookup)
        text = run_main(sop, [src, tmp_path / "out", "--workers", "1"])
        assert looked == ["examplekitchen.test"]
        assert "businesses 1" in text and "owner names 1" in text
        assert [r["business_name"] for r in read_csv(tmp_path / "out.csv")] == ["Example Kitchen Co"]


# ================================================================ site_contacts_pass
class TestSiteContactsPass:
    HOME = ('<a href="/about-us">About</a><a href="mailto:Jane@ExampleKitchen.test?subject=x">mail</a>'
            "<p>Questions: info@examplekitchen.test or logo@2x.png</p>")
    ABOUT = "<p>Jane Example, Owner</p><p>Bob Builder Project Manager</p><p>Our Team, Sales</p>"

    def _fetch(self, pages):
        return lambda u, timeout=15: pages.get(u, "")

    def test_collects_emails_and_titled_contacts(self, monkeypatch):
        monkeypatch.setattr(m, "fetch", self._fetch({"http://examplekitchen.test": self.HOME,
                                                     "http://examplekitchen.test/about-us": self.ABOUT}))
        row = scp.one({"placeId": "p1", "title": "Example Kitchen Co", "website": "examplekitchen.test"})
        assert row["emails"].split("; ") == ["info@examplekitchen.test", "jane@examplekitchen.test"]
        assert "Jane Example (Owner)" in row["contacts"] and "Bob Builder (Project Manager)" in row["contacts"]
        assert "Our Team" not in row["contacts"]

    def test_no_website_means_no_requests(self, monkeypatch):
        monkeypatch.setattr(m, "fetch", lambda *a, **k: pytest.fail("no fetch without a website"))
        assert scp.one({"title": "Example Kitchen Co"})["emails"] == ""

    def test_page_urls_capped_at_ten_and_same_host_only(self):
        home = '<a href="/team">t</a><a href="https://elsewhere.test/about">x</a>'
        urls = scp.page_urls("http://examplekitchen.test", home)
        assert len(urls) <= 10 and "http://examplekitchen.test/team" in urls
        assert not any("elsewhere" in u for u in urls)

    def test_main_skips_places_without_site_and_filtered_ones(self, tmp_path, monkeypatch):
        places = [{"placeId": "p1", "title": "Example Kitchen Co", "website": "examplekitchen.test", "state": "GA",
                   "categoryName": "Kitchen remodeler", "reviewsCount": 3},
                  {"placeId": "p2", "title": "No Site Remodeling", "state": "GA", "categoryName": "Remodeler contractor"},
                  {"placeId": "p3", "title": "Example Roofing Supply", "website": "roofsupply.test", "state": "GA",
                   "categoryName": "Roofing supplier"}]
        src = tmp_path / "maps.json"; src.write_text(json.dumps(places))
        fetched = []
        monkeypatch.setattr(m, "fetch", lambda u, timeout=15: fetched.append(u) or (self.HOME if u == "http://examplekitchen.test" else ""))
        text = run_main(scp, [src, tmp_path / "o", "--workers", "1"])
        assert "sites 1, with email 1" in text
        assert all("roofsupply" not in u and "nosite" not in u for u in fetched)

    def test_bare_manager_title_is_not_junk_filtered(self, monkeypatch):
        monkeypatch.setattr(m, "fetch", self._fetch({"http://examplekitchen.test": "<p>Pat Smith, Office Manager</p>"}))
        row = scp.one({"title": "x", "website": "http://examplekitchen.test"})
        assert row["contacts"] == "Pat Smith (Office Manager)"


# ================================================================ site_js_pass
class FakePage:
    def __init__(self, status=200, html="<html>Jane Example, Owner</html>"):
        self.status, self.html, self.closed = status, html, False
    def goto(self, url, timeout=0, wait_until=""): return types.SimpleNamespace(status=self.status)
    def wait_for_load_state(self, *a, **k): raise TimeoutError("never idle")
    def content(self): return self.html
    def close(self): self.closed = True


def install_fake_playwright(monkeypatch, page, launches):
    class Ctx:
        def route(self, pattern, handler): launches.append(("route", pattern))
        def new_page(self): return page
    class Browser:
        def new_context(self, **kw): launches.append(("ctx", kw.get("user_agent"))); return Ctx()
    class Chromium:
        def launch(self, **kw): launches.append(("launch", kw)); return Browser()
    class PW:
        chromium = Chromium()
    class Starter:
        def start(self): return PW()
    mod = types.ModuleType("playwright.sync_api"); mod.sync_playwright = lambda: Starter()
    monkeypatch.setitem(sys.modules, "playwright", types.ModuleType("playwright"))
    monkeypatch.setitem(sys.modules, "playwright.sync_api", mod)


class TestSiteJsPass:
    def test_js_fetch_without_playwright_returns_empty(self, monkeypatch):
        monkeypatch.setitem(sys.modules, "playwright", None)
        monkeypatch.setitem(sys.modules, "playwright.sync_api", None)
        assert sjp.js_fetch("http://examplekitchen.test") == ""

    def test_js_fetch_renders_with_fake_browser(self, monkeypatch):
        launches, page = [], FakePage()
        install_fake_playwright(monkeypatch, page, launches)
        monkeypatch.setenv("PW_CHROMIUM", "/fake/chromium")
        assert "Jane Example" in sjp.js_fetch("http://examplekitchen.test")
        assert page.closed
        kinds = [k for k, _ in launches]
        assert kinds == ["launch", "ctx", "route"]
        assert launches[0][1]["executable_path"] == "/fake/chromium" and launches[0][1]["headless"] is True

    def test_js_fetch_http_error_page_is_empty(self, monkeypatch):
        install_fake_playwright(monkeypatch, FakePage(status=404), [])
        assert sjp.js_fetch("http://examplekitchen.test/missing") == ""

    def test_work_overrides_fetch_globally(self, monkeypatch):
        """Characterisation (note N5): work() assigns m.fetch = js_fetch for the whole process and never restores it."""
        monkeypatch.setattr(sjp, "js_fetch", lambda u, timeout=15: "")
        original = m.fetch
        sjp.work({"business_name": "Example Kitchen Co", "website": "examplekitchen.test", "listed_phone": "(404) 777-0100"})
        assert m.fetch is sjp.js_fetch and m.fetch is not original

    def test_main_only_renders_rows_with_site_and_no_owner(self, tmp_path, monkeypatch):
        from concurrent.futures import ThreadPoolExecutor
        monkeypatch.setattr(sjp, "ProcessPoolExecutor", ThreadPoolExecutor)   # no subprocess, no browser
        pages = {"http://examplekitchen.test": "<p>Jane Rivers, Owner</p>"}
        rendered = []
        monkeypatch.setattr(sjp, "js_fetch", lambda u, timeout=15: rendered.append(u) or pages.get(u.rstrip("/"), ""))
        cols = ["business_name", "listed_phone", "website", "owners_name", "city", "state", "category", "reviews", "place_id"]
        rows = [dict.fromkeys(cols, "") | {"business_name": "Example Kitchen Co", "website": "examplekitchen.test", "listed_phone": "(404) 777-0100"},
                dict.fromkeys(cols, "") | {"business_name": "Has Owner Co", "website": "owned.test", "owners_name": "Sam Owned"},
                dict.fromkeys(cols, "") | {"business_name": "No Site Co"}]
        src = tmp_path / "enriched.csv"; write_csv(src, rows, cols)
        text = run_main(sjp, [src, tmp_path / "o", "--workers", "1"])
        assert "sites to render: 1" in text and "1 new owner names" in text
        assert not any("owned.test" in u for u in rendered)
        assert json.loads((tmp_path / "o.json").read_text())[0]["owners_name"] == "Jane Rivers"


# ================================================================ treg_owner_cascade
CASCADE_COLS = ["business_name", "website", "owners_name", "reviews"]


def cascade_rows():
    return [
        {"business_name": "Example Kitchen Co", "website": "https://www.examplekitchen.test/", "owners_name": "", "reviews": "80"},
        {"business_name": "Example Bath Co", "website": "examplebath.test", "owners_name": "", "reviews": "10"},
        {"business_name": "Facebook Only Co", "website": "https://facebook.com/example", "owners_name": "", "reviews": "500"},
        {"business_name": "Already Owned Co", "website": "owned.test", "owners_name": "Sam Owned", "reviews": "900"},
    ]


class FakeTreg:
    """Scripted responses per (tool, domain). Every call is recorded; cost is per tool."""
    COST = {"icypeas.people.search": 0.001, "crawl4ai.people.search": 0.003, "leadmagic.x.employee-finder": 0.004,
            "hunter.companies.emails": 0.02, "crustdata.people.search": 0.02}
    def __init__(self, script=None):
        self.calls, self.script = [], script or {}
    def __call__(self, tool, body=None, query=None, cap="0.05"):
        dom = ((body or {}).get("where", {}).get("company", {}).get("domain")
               or (body or {}).get("company_domain") or (query or {}).get("domain")
               or (((body or {}).get("query") or {}).get("currentCompanyWebsite") or {}).get("include", [""])[0]
               or "")
        self.calls.append((tool, dom))
        resp = self.script.get((tool, dom), {})
        cost = self.COST[tool] if resp else 0.0
        toc.spent += cost
        return resp, cost


class TestTregOwnerCascade:
    CRAWL_HIT = {"data": [{"first_name": "Jane", "last_name": "Example", "title": "Owner",
                           "insight": {"seniority": "owner_founder"}, "email": {"value": "jane@examplekitchen.test"}}]}

    def test_domain_helper(self):
        assert toc.domain("https://www.examplekitchen.test/path") == "examplekitchen.test"
        assert toc.domain("examplebath.test") == "examplebath.test"
        assert toc.domain("https://facebook.com/example") == ""
        assert toc.domain("") == ""

    def test_pick_owner_titles(self):
        row = lambda t: [{"n": "Jane Example", "t": t}]
        f = lambda rows: toc.pick(rows, lambda r: r["n"], lambda r: r["t"])
        assert f(row("Owner"))["name"] == "Jane Example"
        assert f(row("Co-Founder & CEO"))
        assert f(row("Vice President")) is None
        assert f(row("Project Manager")) is None

    def test_pick_partner_and_assistant_titles_defect(self):
        """DEFECT D4 (characterisation): OWNER_RE accepts any title containing 'partner' or 'president', so 'Channel
        Partner' and 'Assistant to the President' are treated as owners."""
        f = lambda t: toc.pick([{"n": "Jane Example", "t": t}], lambda r: r["n"], lambda r: r["t"])
        assert f("Channel Partner") is not None
        assert f("Assistant to the President") is not None

    def test_crawl4ai_hit_stops_cascade_and_records_statuses(self, tmp_path, monkeypatch):
        path = tmp_path / "master.csv"; write_csv(path, cascade_rows(), CASCADE_COLS)
        fake = FakeTreg({("crawl4ai.people.search", "examplekitchen.test"): self.CRAWL_HIT})
        monkeypatch.setattr(toc, "call", fake)
        run_main(toc, [path, "--budget", "1.00", "--target", "50"])
        rows = {r["business_name"]: r for r in read_csv(path)}
        k = rows["Example Kitchen Co"]
        assert k["treg_owner_name"] == "Jane Example" and k["treg_source"] == "crawl4ai" and k["treg_status"] == "found"
        assert k["treg_owner_email"] == "jane@examplekitchen.test"
        assert k["s_icypeas"] == "empty" and k["s_crawl4ai"] == "hit" and k["s_leadmagic"] == ""
        b = rows["Example Bath Co"]
        assert b["treg_status"] == "none found" and all(b["s_" + s] == "empty" for s in toc.SCRAPERS)
        assert rows["Facebook Only Co"]["treg_status"] == "" and rows["Already Owned Co"]["treg_status"] == ""
        assert not any(d in ("facebook.com", "owned.test") for _, d in fake.calls)

    def test_budget_stops_further_requests(self, tmp_path, monkeypatch):
        path = tmp_path / "master.csv"; write_csv(path, cascade_rows(), CASCADE_COLS)
        script = {("icypeas.people.search", "examplekitchen.test"): {"leads": [{"firstname": "X", "lastname": "Y", "headline": "Intern"}]}}
        fake = FakeTreg(script)
        monkeypatch.setattr(toc, "call", fake)
        text = run_main(toc, [path, "--budget", "0.003", "--target", "50"])
        # icypeas costs 0.001 -> spent 0.001; crawl4ai worst case 0.004 would pass 0.003, so the cascade stops.
        assert fake.calls == [("icypeas.people.search", "examplekitchen.test")]
        assert "budget reached" in text
        rows = {r["business_name"]: r for r in read_csv(path)}
        assert rows["Example Kitchen Co"]["s_icypeas"] == "no-owner" and rows["Example Kitchen Co"]["s_crawl4ai"] == ""
        assert rows["Example Bath Co"]["s_icypeas"] == ""

    def test_target_stops_after_enough_owners(self, tmp_path, monkeypatch):
        path = tmp_path / "master.csv"; write_csv(path, cascade_rows(), CASCADE_COLS)
        script = {("crawl4ai.people.search", d): self.CRAWL_HIT for d in ("examplekitchen.test", "examplebath.test")}
        fake = FakeTreg(script); monkeypatch.setattr(toc, "call", fake)
        run_main(toc, [path, "--budget", "1.0", "--target", "1", "--only", "crawl4ai"])
        assert [d for _, d in fake.calls] == ["examplekitchen.test"]

    def test_never_repeats_a_scraper_that_already_missed(self, tmp_path, monkeypatch):
        rows = cascade_rows()[:1]
        cols = CASCADE_COLS + toc.NEW_COLS
        rows[0].update({c: "" for c in toc.NEW_COLS}); rows[0]["s_icypeas"] = "empty"
        path = tmp_path / "master.csv"; write_csv(path, rows, cols)
        fake = FakeTreg(); monkeypatch.setattr(toc, "call", fake)
        run_main(toc, [path, "--budget", "1.0", "--target", "5"])
        assert "icypeas.people.search" not in [t for t, _ in fake.calls]

    def test_include_owned_records_agreement(self, tmp_path, monkeypatch):
        rows = [cascade_rows()[3]]; rows[0]["owners_name"] = "Jane Example"
        path = tmp_path / "master.csv"; write_csv(path, rows, CASCADE_COLS)
        fake = FakeTreg({("crawl4ai.people.search", "owned.test"): self.CRAWL_HIT}); monkeypatch.setattr(toc, "call", fake)
        run_main(toc, [path, "--budget", "1.0", "--target", "5", "--only", "crawl4ai", "--include-owned"])
        assert read_csv(path)[0]["treg_review"] == "agrees with existing owner"

    def test_rejected_rows_move_to_treg_prev_and_rerun(self, tmp_path, monkeypatch):
        cols = CASCADE_COLS + toc.NEW_COLS + ["treg_prev", "treg_review"]
        row = {c: "" for c in cols} | {"business_name": "Example Kitchen Co", "website": "examplekitchen.test", "reviews": "1",
                                       "treg_owner_name": "Wrong Person", "treg_owner_title": "Owner", "treg_source": "icypeas",
                                       "treg_status": "rejected", "treg_review": "reject: not him", "s_icypeas": "hit"}
        path = tmp_path / "master.csv"; write_csv(path, [row], cols)
        fake = FakeTreg({("crawl4ai.people.search", "examplekitchen.test"): self.CRAWL_HIT}); monkeypatch.setattr(toc, "call", fake)
        run_main(toc, [path, "--budget", "1.0", "--target", "5", "--only", "crawl4ai"])
        r = read_csv(path)[0]
        assert r["treg_prev"].startswith("Wrong Person | Owner | via icypeas") and r["treg_owner_name"] == "Jane Example"

    def test_call_uses_dummy_key_and_real_cost_header(self, monkeypatch):
        seen = {}
        class R(io.BytesIO):
            headers = {"x-treg-cost-micro": "3000"}
            def __enter__(self): return self
            def __exit__(self, *a): return False
        def fake_urlopen(req, timeout=0):
            seen["token"] = req.get_header("X-treg-token"); seen["cap"] = req.get_header("X-treg-route-max-cost")
            seen["url"] = req.full_url; return R(b'{"ok": 1}')
        monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
        j, c = toc.call("crawl4ai.people.search", {"limit": 1})
        assert j == {"ok": 1} and c == pytest.approx(0.003) and toc.spent == pytest.approx(0.003)
        assert seen["token"] == "dummy-treg-key" and seen["cap"] == "0.05" and seen["url"].startswith("https://treg.to/call/")

    def test_call_empty_balance_exits_and_other_http_error_is_returned(self, monkeypatch):
        def raise_402(req, timeout=0):
            raise urllib.error.HTTPError("u", 402, "x", {}, io.BytesIO(b'{"error":"insufficient_balance"}'))
        monkeypatch.setattr(urllib.request, "urlopen", raise_402)
        with pytest.raises(SystemExit):
            toc.call("x.y")
        def raise_404(req, timeout=0):
            raise urllib.error.HTTPError("u", 404, "x", {}, io.BytesIO(b"nope"))
        monkeypatch.setattr(urllib.request, "urlopen", raise_404)
        j, c = toc.call("x.y")
        assert j["_error"].startswith("http 404") and c == 0.0

    def test_call_blocked_network_returns_error(self, expect_blocked):
        j, c = toc.call("crawl4ai.people.search", {"limit": 1})
        assert "_error" in j and c == 0.0 and len(expect_blocked.take()) == 1


# ================================================================ treg_phone_cascade
PHONE_COLS = ["business_name", "website", "owners_name", "owners_number", "owner_number_source", "treg_owner_name", "treg_review"]


def phone_rows():
    z = dict.fromkeys(PHONE_COLS, "")
    return [z | {"business_name": "Example Kitchen Co", "website": "https://examplekitchen.test", "owners_name": "Jane Example"},
            z | {"business_name": "Example Bath Co", "website": "examplebath.test", "owners_name": "Bob Bath-Smith, Jr."},
            z | {"business_name": "Has Number Co", "website": "hasnum.test", "owners_name": "Sam Owned",
                 "owners_number": "(404) 777-0150", "owner_number_source": "website"},
            z | {"business_name": "Maps Only Co", "website": "mapsonly.test", "owners_name": "Pat Mapsonly",
                 "owners_number": "(404) 777-0151", "owner_number_source": "same as Maps (owner named on BBB)"}]


class FakePhone:
    def __init__(self, script):
        self.script, self.calls = script, []
    def __call__(self, tool, query=None, body=None, cap="0.1"):
        who = (body or {}).get("name") or ((query or {}).get("first_name", "") + " " + (query or {}).get("last_name", ""))
        self.calls.append((tool, who))
        resp, cost = self.script.get((tool, who), ({}, 0.0))
        tpc.spent += cost
        return resp, cost


class TestTregPhoneCascade:
    def test_split_name(self):
        assert tpc.split_name("Jane Example") == ("Jane", "Example")
        assert tpc.split_name('Bob "Bobby" Smith') == ("Bob", "Smith")
        assert tpc.split_name("Bob Bath-Smith, Jr.") == ("Bob", "Bath-Smith")
        assert tpc.split_name("Madonna") == ("", "")

    def test_find_phone(self):
        assert tpc.find_phone({"person": {"mobile_phone": "+1 404-777-0177"}}) == "+1 404-777-0177"
        # DEFECT D6 (characterisation): any bare 10-18 digit string under any key is accepted, e.g. an id or a credit count.
        assert tpc.find_phone({"request_id": "1234567890123"}) == "1234567890123"
        assert tpc.find_phone([{"x": 1}, {"phones": ["(404) 777-0178"]}]) == "(404) 777-0178"
        assert tpc.find_phone({"phone_count": 3}) is None

    def test_domain(self):
        assert tpc.domain("https://www.examplekitchen.test/x") == "examplekitchen.test"

    def test_order_runs_numberless_owners_first_and_skips_owners_with_distinct_number(self, tmp_path, monkeypatch):
        path = tmp_path / "master.csv"; write_csv(path, phone_rows(), PHONE_COLS)
        fake = FakePhone({("aiark.people.phone.find", "Jane Example"): ({"data": {"mobile_phone": "+1 404-777-0177"}}, 0.02)})
        monkeypatch.setattr(tpc, "call_aiark", None, raising=False)
        monkeypatch.setattr(tpc, "call", fake)
        text = run_main(tpc, [path, "--budget", "3.00"])
        rows = {r["business_name"]: r for r in read_csv(path)}
        assert rows["Example Kitchen Co"]["treg_phone"] == "+1 404-777-0177" and rows["Example Kitchen Co"]["treg_phone_source"] == "aiark"
        assert rows["Example Kitchen Co"]["s_million_phone"] == ""            # hit stops the cascade
        assert rows["Example Bath Co"]["s_aiark_phone"] == "empty" and rows["Example Bath Co"]["s_million_phone"] == "empty"
        who = [w for _, w in fake.calls]
        assert "Sam Owned" not in " ".join(who), "owner with a distinct number is not enriched"
        assert who.index("Pat Mapsonly") > who.index("Bob Bath-Smith"), "numberless owners first, Maps-only owners last"
        assert "owners to enrich: 3" in text

    def test_budget_stops_further_requests(self, tmp_path, monkeypatch):
        path = tmp_path / "master.csv"; write_csv(path, phone_rows(), PHONE_COLS)
        fake = FakePhone({("aiark.people.phone.find", "Jane Example"): ({"data": {"mobile_phone": "+1 404-777-0177"}}, 0.02)})
        monkeypatch.setattr(tpc, "call", fake)
        text = run_main(tpc, [path, "--budget", "0.04"])
        # after Jane: spent 0.02; next aiark worst case 0.03 -> 0.05 > 0.04, so the second owner is never called.
        assert [w for _, w in fake.calls] == ["Jane Example"]
        assert "budget reached" in text

    def test_charged_without_number_and_error_statuses(self, tmp_path, monkeypatch):
        rows = phone_rows()[:2]
        path = tmp_path / "master.csv"; write_csv(path, rows, PHONE_COLS)
        fake = FakePhone({("aiark.people.phone.find", "Jane Example"): ({"data": {"note": "none"}}, 0.02),
                          ("millionphones.people.phone.find", "Jane Example"): ({"_error": "http 500"}, 0.0)})
        monkeypatch.setattr(tpc, "call", fake)
        run_main(tpc, [path, "--budget", "3.0"])
        j = {r["business_name"]: r for r in read_csv(path)}["Example Kitchen Co"]
        assert j["s_aiark_phone"] == "charged-no-number" and j["s_million_phone"] == "error:http 500" and j["treg_phone"] == ""

    def test_does_not_repeat_a_step_already_recorded(self, tmp_path, monkeypatch):
        cols = PHONE_COLS + ["treg_phone", "treg_phone_source", "s_aiark_phone", "s_million_phone"]
        row = dict.fromkeys(cols, "") | phone_rows()[0] | {"s_aiark_phone": "empty"}
        path = tmp_path / "master.csv"; write_csv(path, [row], cols)
        fake = FakePhone({}); monkeypatch.setattr(tpc, "call", fake)
        run_main(tpc, [path, "--budget", "3.0"])
        assert [t for t, _ in fake.calls] == ["millionphones.people.phone.find"]

    def test_rejected_treg_owner_is_not_used_as_name(self, tmp_path, monkeypatch):
        z = dict.fromkeys(PHONE_COLS, "") | {"business_name": "Example Kitchen Co", "website": "examplekitchen.test",
                                             "treg_owner_name": "Wrong Person", "treg_review": "reject: wrong"}
        path = tmp_path / "master.csv"; write_csv(path, [z], PHONE_COLS)
        fake = FakePhone({}); monkeypatch.setattr(tpc, "call", fake)
        run_main(tpc, [path, "--budget", "3.0"])
        assert fake.calls == []

    def test_free_phone_in_response_is_ignored_defect(self, tmp_path, monkeypatch):
        """DEFECT D5 (characterisation): a response that contains a phone but cost 0 is treated as 'empty' because the
        parse is gated on cost > 0. Safe for pay-on-result routes, but a route that bills nothing would hide a result."""
        path = tmp_path / "master.csv"; write_csv(path, phone_rows()[:1], PHONE_COLS)
        fake = FakePhone({("aiark.people.phone.find", "Jane Example"): ({"data": {"mobile_phone": "+1 404-777-0177"}}, 0.0)})
        monkeypatch.setattr(tpc, "call", fake)
        run_main(tpc, [path, "--budget", "3.0"])
        r = read_csv(path)[0]
        assert r["treg_phone"] == "" and r["s_aiark_phone"] == "empty"

    def test_call_uses_dummy_key(self, monkeypatch):
        seen = {}
        class R(io.BytesIO):
            headers = {"x-treg-cost-micro": "20000"}
            def __enter__(self): return self
            def __exit__(self, *a): return False
        def fake_urlopen(req, timeout=0):
            seen["token"] = req.get_header("X-treg-token"); seen["method"] = req.get_method(); return R(b'{"mobile_phone": "404-777-0177"}')
        monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
        j, c = tpc.call("aiark.people.phone.find", body={"name": "Jane Example", "domain": "examplekitchen.test"})
        assert seen == {"token": "dummy-treg-key", "method": "POST"} and c == pytest.approx(0.02)
        assert tpc.RAW and tpc.RAW[0][0] == "aiark.people.phone.find"

    def test_call_blocked_network_returns_error(self, expect_blocked):
        j, c = tpc.call("aiark.people.phone.find", body={"name": "x"})
        assert "_error" in j and c == 0.0 and len(expect_blocked.take()) == 1


# ================================================================ guard self-test
def test_guard_records_unmocked_calls_and_fixture_would_fail(expect_blocked):
    with pytest.raises(OSError):
        urllib.request.urlopen("https://example.test/")
    with pytest.raises(OSError):
        socket.create_connection(("example.test", 443))
    assert len(expect_blocked.take()) == 2


def test_only_dummy_keys_reach_the_tools():
    assert os.environ["FIRECRAWL_API_KEY"] == "dummy-firecrawl-key"
    assert os.environ["APIFY_API_TOKEN"] == "dummy-apify-token"
    assert os.environ["TREG_API_KEY_BLITZ"] == "dummy-treg-key"
