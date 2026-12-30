"""Discovery: Firecrawl search plus Maps-style listings across configured cities, deduped, then screened."""
from . import normalize, filters


def plan_queries(cfg, cities=None):
    cities = cities or cfg["cities"]
    plan = []
    for c in cities:
        plan += [("search", q.format(city=c), c) for q in cfg["search_queries"]]
        plan += [("maps", q, c) for q in cfg["maps_queries"]]
    return plan


def discover(cfg, client, cities=None, stop_on_budget=True):
    """Returns (kept leads, dropped [(lead, reason)], raw_count, stopped_reason)."""
    from .budget import BudgetExceeded
    raw, stopped = [], None
    for kind, q, city in plan_queries(cfg, cities):
        try:
            rows = client.search(q, cfg["results_per_query"]) if kind == "search" else client.maps(q, city)
        except BudgetExceeded as e:
            stopped = "budget: %s" % e
            break
        for r in rows:
            r.setdefault("city", city)
            raw.append(r)
    leads = normalize.dedupe(raw)
    kept, dropped = filters.screen(leads, cfg)
    return kept, dropped, len(raw), stopped
