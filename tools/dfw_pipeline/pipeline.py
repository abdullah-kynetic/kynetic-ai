"""Orchestration: discover -> dedupe -> exclude -> research -> gov/email/phones -> score -> report -> final guard."""
import json, os
from . import discovery, filters, report, scoring
from .analysis import HeuristicAnalyzer, is_commercial_only
from .budget import BudgetExceeded
from .gov import lookup
from .phones import extract_owner_cells

PAGE_PATHS = [("home", ""), ("services", "services"), ("about", "about"), ("contact", "contact")]


def scrape_site(client, domain, n_pages):
    pages = {}
    for label, path in PAGE_PATHS[:n_pages]:
        url = "https://%s/%s" % (domain, path)
        p = client.scrape(url)
        if p.get("status") == "unavailable" and label == "home":
            return pages
        pages[label] = dict(p, url=url)
    return pages


def run(cfg, client, gov, treg, out_dir, today, cities=None, analyzer=None):
    analyzer = analyzer or HeuristicAnalyzer(cfg, today)
    kept, dropped, raw, stopped = discovery.discover(cfg, client, cities)
    summary = {"as_of": today, "raw_listings": raw, "unique_after_dedupe": len(kept) + len(dropped),
               "excluded_before_enrichment": [{"name": l.get("name"), "reason": r} for l, r in dropped],
               "discovery_stopped": stopped, "reports": [], "skipped": [], "refused_treg": []}
    for lead in kept:                                        # never enrich an excluded lead, even if one slipped through
        assert not filters.exclusion_reason(lead, cfg), lead.get("name")
        try:
            pages = scrape_site(client, lead["domain"], cfg["estimates"]["pages_per_business"]) if lead.get("domain") else {}
        except BudgetExceeded as e:
            summary["skipped"].append({"name": lead.get("name"), "reason": "budget: not researched"})
            summary["research_stopped"] = str(e)
            break
        facts = analyzer.analyze(lead, pages)
        if is_commercial_only(facts):
            summary["skipped"].append({"name": lead.get("name"), "reason": "commercial_only (site text)"})
            continue
        owner = facts["owner_name"]["value"] if facts["owner_name"]["status"] == "found" else None
        cells, discarded = [], {}
        for p in pages.values():
            k, d = extract_owner_cells(p.get("markdown", ""), owner, p["url"], today)
            cells += k
            for c, n in d.items():
                discarded[c] = discarded.get(c, 0) + n
        email = treg.owner_email(owner, lead.get("domain"))
        g = lookup(gov, lead)
        sc = scoring.score(facts, g, cfg)
        rec = {"lead": lead, "as_of": today, "synthetic": bool(lead.get("synthetic")), "facts": facts, "gov": g,
               "owner_email": email, "owner_cells": cells, "discarded_phone_counts": discarded, "score": sc}
        base = report.write(rec, cfg, out_dir)
        if base is None:
            summary["skipped"].append({"name": lead.get("name"), "reason": "blocked by final output exclusion"})
            continue
        summary["reports"].append({"name": lead.get("name"), "file": os.path.relpath(base, out_dir) + ".md",
                                   "fit_score": sc["fit_score"], "worth_a_call": sc["worth_a_call"]})
    summary["reports"].sort(key=lambda r: -r["fit_score"])
    summary["refused_treg"] = list(treg.refused)
    summary["credits"] = client.budget.snapshot()
    summary["synthetic"] = any(l.get("synthetic") for l in kept)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "index.json"), "w") as f:
        json.dump(summary, f, indent=2)
    return summary
