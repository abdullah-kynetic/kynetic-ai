"""One markdown and one JSON report per company. The fit score section is always last."""
import json, os, re
from .filters import output_clean


def slug(lead):
    base = lead.get("domain") or re.sub(r"[^a-z0-9]+", "-", lead.get("name", "x").lower()).strip("-")
    return re.sub(r"[^a-z0-9.\-]+", "-", base)[:60].strip("-")


def _v(f):
    if f.get("status") != "found":
        return "unknown" + (" (%s)" % f["note"] if f.get("note") else "")
    return "%s  _[source: %s, as of %s]_" % (json.dumps(f["value"], ensure_ascii=False), f.get("source") or "n/a", f.get("as_of") or "n/a")


def to_markdown(r):
    L = r["lead"]
    out = []
    if r["synthetic"]:
        out.append("> **SYNTHETIC DATA.** Produced from test fixtures, not from real businesses.\n")
    out.append("# %s" % L.get("name", "unknown"))
    out.append("Domain: %s | City: %s | Research date: %s\n" % (L.get("domain") or "unknown", L.get("city") or "unknown", r["as_of"]))
    out.append("## Discovery sources")
    out += ["- %s %s" % (s["source"], s["url"]) for s in L["sources"]]
    F = r["facts"]
    sections = [("Services", "services"), ("Residential vs commercial", "segment"), ("Owner name", "owner_name"),
                ("Crew size", "crew_size"), ("Job volume signals", "jobs_completed"), ("Years in business", "years_in_business"),
                ("Reviews", "reviews"), ("Review velocity", "review_velocity"), ("Owner replies to reviews", "review_reply_evidence"),
                ("Ad signals", "ad_signals"), ("Website and lead handling (form, click-to-call, chat)", "lead_handling"),
                ("Speed to reply (public evidence only; nobody was contacted)", "speed_to_reply"), ("Social", "social")]
    for title, key in sections:
        out += ["\n## " + title, _v(F[key])]
    out.append("\n## Government contracts")
    for src, g in r["gov"].items():
        out.append("- %s: %s" % (src, ("unavailable: " + g.get("reason", "")) if g["status"] != "ok" else "%d record(s) %s" % (len(g["records"]), json.dumps(g["records"]) if g["records"] else "")))
    out.append("\n## Owner contact")
    e = r["owner_email"]
    out.append("- Email: %s (%s)%s" % (e.get("email") or "unavailable", e["status"], " - " + e["reason"] if e.get("reason") else ""))
    if r["owner_cells"]:
        out += ["- Owner cell: %s _[source: %s, as of %s]_" % (c["number"], c["source"], c["as_of"]) for c in r["owner_cells"]]
    else:
        out.append("- Owner cell: none identified (non-owner and unclassified numbers are not stored)")
    s = r["score"]
    out.append("\n## Fit score")
    out.append("**%.1f / 10** (has-the-problem %.1f, can-pay %.1f; target $%s+ setup, $%s+/mo; confidence %.2f; provisional weights)" % (
        s["fit_score"], s["problem_score"], s["pay_score"], format(s["target_offer"]["setup_usd"], ","), format(s["target_offer"]["monthly_usd"], ","), s["confidence"]))
    out.append("Worth a human call: **%s**" % ("yes" if s["worth_a_call"] else "no"))
    out.append("Problem signals: " + json.dumps(s["problem_signals"]))
    out.append("Pay signals: " + json.dumps(s["pay_signals"]))
    return "\n".join(out) + "\n"


def write(r, cfg, out_dir):
    """Final output guard. Returns the base path or None if the report must not be written."""
    L = r["lead"]
    from .filters import exclusion_reason
    if exclusion_reason(L, cfg) or not output_clean([L.get("name"), L.get("address"), L.get("website"), L.get("domain")], cfg):
        return None
    md = to_markdown(r)
    if not output_clean([md], cfg):
        return None
    os.makedirs(os.path.join(out_dir, "reports"), exist_ok=True)
    base = os.path.join(out_dir, "reports", slug(L))
    with open(base + ".md", "w") as f:
        f.write(md)
    with open(base + ".json", "w") as f:
        json.dump({k: v for k, v in r.items()}, f, indent=2, default=str)
    return base
