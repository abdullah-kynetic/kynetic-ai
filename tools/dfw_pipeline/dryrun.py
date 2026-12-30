"""Offline dry run: cities, estimated business count, estimated Firecrawl credits. Makes no calls."""
import math
from .budget import validate_budget_config
from .discovery import plan_queries


def estimate(cfg):
    caps = validate_budget_config(cfg)
    c, e = cfg["credit_costs"], cfg["estimates"]
    per_search = math.ceil(cfg["results_per_query"] / 10) * c["search_per_10_results"]
    rows, tot_raw, tot_disc = [], 0, 0
    for city in cfg["cities"]:
        plan = plan_queries(cfg, [city])
        ns = sum(1 for k, _, _ in plan if k == "search")
        nm = sum(1 for k, _, _ in plan if k == "maps")
        raw = ns * cfg["results_per_query"] + nm * e["listings_per_maps_query"]
        disc = ns * per_search + nm * c["maps_listing_page"]
        rows.append({"city": city, "queries": ns + nm, "raw_listings": raw, "discovery_credits": disc})
        tot_raw += raw
        tot_disc += disc
    unique = round(tot_raw * e["dedupe_survival"])
    kept = round(unique * e["filter_survival"])
    research = kept * e["pages_per_business"]
    total = tot_disc + research
    cap = sum(caps.values())
    return {
        "cities": rows, "estimated_raw_listings": tot_raw, "estimated_unique_businesses": unique,
        "estimated_businesses_after_exclusions": kept, "discovery_credits": tot_disc, "research_credits": research,
        "estimated_total_credits": total, "budget": {"order": list(caps), "caps": caps, "total_cap": cap},
        "fits_budget": total <= cap,
        "max_businesses_researchable_after_discovery": max(0, (cap - tot_disc) // e["pages_per_business"]),
        "note": "Estimates from config defaults, not measured. A live run stops before any cap is passed.",
    }


def render(est):
    L = ["DFW pipeline dry run (offline, no calls made)", "", "%-14s %8s %12s %18s" % ("city", "queries", "raw listings", "discovery credits")]
    for r in est["cities"]:
        L.append("%-14s %8d %12d %18d" % (r["city"], r["queries"], r["raw_listings"], r["discovery_credits"]))
    L += ["", "Estimated raw listings:            %d" % est["estimated_raw_listings"],
          "Estimated unique businesses:       %d" % est["estimated_unique_businesses"],
          "After FL/OK/AM-1/trade exclusions: %d" % est["estimated_businesses_after_exclusions"],
          "Estimated Firecrawl credits:       %d (discovery %d + research %d)" % (est["estimated_total_credits"], est["discovery_credits"], est["research_credits"]),
          "Budget: blitz 1000 then legend 1000 (total %d); fits: %s" % (est["budget"]["total_cap"], "yes" if est["fits_budget"] else "NO"),
          "Researchable after discovery within budget: %d businesses" % est["max_businesses_researchable_after_discovery"],
          est["note"]]
    return "\n".join(L)
