"""Firecrawl access behind an interface. Fixture client for tests and dry runs; live client is gated and off.

Record shape returned by search/maps: name, address, city, state, phone, website, place_id, rating,
review_count, category, description, source, source_url, found_at.
"""
import json, os
from .budget import Budget
from .gate import require_live


class FirecrawlClient:
    def __init__(self, cfg, budget):
        self.cfg, self.budget = cfg, budget
        self.costs = cfg["credit_costs"]
        self.calls = []

    def _charge(self, kind, credits):
        acct = self.budget.reserve(credits)
        self.calls.append({"kind": kind, "credits": credits, "account": acct})
        return acct

    def search(self, query, limit):
        self._charge("search", -(-limit // 10) * self.costs["search_per_10_results"])
        return self._search(query, limit)

    def maps(self, query, city):
        self._charge("maps", self.costs["maps_listing_page"])
        return self._maps(query, city)

    def scrape(self, url):
        self._charge("scrape", self.costs["scrape_page"])
        return self._scrape(url)


class FixtureFirecrawl(FirecrawlClient):
    """Reads synthetic fixtures. Never touches the network. Charges credits as a live run would."""

    def __init__(self, cfg, budget, fixture_dir):
        super().__init__(cfg, budget)
        def load(n):
            p = os.path.join(fixture_dir, n)
            return json.load(open(p)) if os.path.exists(p) else {}
        self.fx_search, self.fx_maps, self.fx_pages = load("search.json"), load("maps.json"), load("pages.json")

    def _search(self, query, limit):
        return [dict(r, synthetic=True, source="search") for r in self.fx_search.get(query, [])][:limit]

    def _maps(self, query, city):
        return [dict(r, synthetic=True, source="maps") for r in self.fx_maps.get("%s|%s" % (query, city), [])]

    def _scrape(self, url):
        return self.fx_pages.get(url, {"markdown": "", "html": "", "status": "unavailable"})


class LiveFirecrawl(FirecrawlClient):
    """Real Firecrawl calls. Gated off. Not exercised by tests; needs Abdullah's yes and a reviewed run plan."""

    def __init__(self, cfg, budget):
        require_live(cfg, "LiveFirecrawl")
        super().__init__(cfg, budget)

    def _search(self, query, limit):
        raise NotImplementedError("live search wiring waits for Abdullah's approved run plan")

    _maps = _scrape = _search
