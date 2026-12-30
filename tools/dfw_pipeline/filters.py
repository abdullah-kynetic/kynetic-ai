"""Exclusions. Applied before enrichment and again to final output."""
import re
from .normalize import norm_domain


def compact(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


# AM-1 Roofing spellings: AM-1, AM 1, AM1, A.M. 1, AM-One, Am One, "AM 1st"? (not included).
_AM1 = re.compile(r"(?:^|[^a-z0-9])a\.?\s*m\.?[\s\-_.]*(?:1|one|i)(?:(?![a-z0-9])|(?=roof))[\s\-_.&a-z]*roof")


def is_am1(*texts):
    for t in texts:
        if not t:
            continue
        low = t.lower()
        if _AM1.search(low):
            return True
    return False


def state_of(rec, cfg):
    st = (rec.get("state") or "").strip().upper()
    if st:
        return st
    m = re.search(r",\s*([A-Za-z]{2})\.?\s+\d{5}", rec.get("address", "") or "")
    return m.group(1).upper() if m else ""


def exclusion_reason(rec, cfg):
    """Return a reason string if the record must never be enriched or output, else None."""
    ex = cfg["exclusions"]
    name, addr = rec.get("name", ""), rec.get("address", "")
    web = rec.get("website", "") or ""
    if is_am1(name, addr, web, norm_domain(web), " ".join(rec.get("aliases", []))):
        return "am1_roofing"
    st = state_of(rec, cfg)
    if st in ex["states"]:
        return "state_" + st
    low = (addr + " " + (rec.get("city") or "")).lower()
    if any(re.search(r"\b" + n + r"\b", low) for n in ex["state_names"]):
        return "state_name"
    return None


def trade_reason(rec, cfg):
    """Skip commercial-only and unrelated trades. Uses listing category, name and description only."""
    kw = cfg["keywords"]
    text = " ".join([rec.get("name", ""), rec.get("category", "") or "", rec.get("description", "") or ""]).lower()
    if any(k in text for k in kw["commercial_only"]):
        return "commercial_only"
    wanted = any(k in text for k in kw["include"])
    if any(k in text for k in kw["unrelated_trades"]) and not wanted:
        return "unrelated_trade"
    if not wanted:
        return "not_remodeling"
    return None


def screen(leads, cfg):
    """Split leads into (kept, dropped[(lead, reason)])."""
    kept, dropped = [], []
    for l in leads:
        r = exclusion_reason(l, cfg) or trade_reason(l, cfg)
        (dropped.append((l, r)) if r else kept.append(l))
    return kept, dropped


def output_clean(text_fields, cfg):
    """Final output guard: True if the report is safe to write."""
    if is_am1(*text_fields):
        return False
    return True
