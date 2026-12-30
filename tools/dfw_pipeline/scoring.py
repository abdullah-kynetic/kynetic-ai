"""0-10 fit score = has-the-problem x can-pay ($10K+ setup, $2K+/month). Weights/thresholds live in config.json."""


def _f(facts, key):
    f = facts.get(key) or {}
    return f.get("value") if f.get("status") == "found" else None


def problem_signals(facts, th):
    lh, sp, rv = _f(facts, "lead_handling"), _f(facts, "speed_to_reply"), _f(facts, "review_velocity")
    ads, rr = _f(facts, "ad_signals"), _f(facts, "review_reply_evidence")
    s = {
        "no_live_chat": None if lh is None else 0.0 if lh["live_chat"] else 1.0,
        "no_click_to_call": None if lh is None else 0.0 if lh["click_to_call"] else 1.0,
        "no_contact_form": None if lh is None else 0.0 if lh["contact_form"] else 1.0,
        "slow_reply_evidence": None if sp is None else min(1.0, sp["slow_mentions"] / 2.0),
        "high_review_velocity": None if rv is None else min(1.0, rv["per_month"] / th["review_velocity_full_per_month"]),
        "unanswered_reviews": None if rr is None or not rr["sampled"] else 1.0 - rr["owner_replied"] / rr["sampled"],
    }
    if ads is None:
        s["ads_with_gaps"] = None
    elif not ads["ads"]:
        s["ads_with_gaps"] = 0.0
    elif lh is None:
        s["ads_with_gaps"] = None
    else:
        s["ads_with_gaps"] = (int(not lh["live_chat"]) + int(not lh["click_to_call"]) + int(not lh["contact_form"])) / 3.0
    return s


def pay_signals(facts, gov, th, premium_kw):
    seg, crew, jobs = _f(facts, "segment"), _f(facts, "crew_size"), _f(facts, "jobs_completed")
    rev, ads, yrs, svc = _f(facts, "reviews"), _f(facts, "ad_signals"), _f(facts, "years_in_business"), _f(facts, "services")
    ok = [g for g in (gov or {}).values() if g.get("status") == "ok"]
    if not ok:
        gv = None
    else:
        gv = 1.0 if any(g.get("records") for g in ok) else 0.0
    prem = None if svc is None else min(1.0, sum(1 for k in premium_kw if any(k in x for x in svc)) / 2.0)
    return {
        "residential_focus": None if seg is None else {"residential": 1.0, "mixed": 0.5, "commercial": 0.0}[seg["verdict"]],
        "crew_size": None if crew is None else min(1.0, crew / th["crew_size_full"]),
        "job_volume": None if jobs is None else min(1.0, jobs / th["job_volume_full"]),
        "review_count": None if rev is None or rev.get("count") is None else min(1.0, rev["count"] / th["review_count_full"]),
        "ads_running": None if ads is None else 1.0 if ads["ads"] else 0.0,
        "years_in_business": None if yrs is None else min(1.0, yrs / th["years_full"]),
        "premium_services": prem,
        "gov_contracts": gv,
    }


def _sub(signals, weights):
    tot = sum(weights.values())
    known = sum(w for k, w in weights.items() if signals.get(k) is not None)
    got = sum(w * signals[k] for k, w in weights.items() if signals.get(k) is not None)
    return 10.0 * got / tot, known / tot


def score(facts, gov, cfg):
    sc = cfg["scoring"]
    th = sc["thresholds"]
    ps = problem_signals(facts, th)
    ys = pay_signals(facts, gov, th, cfg["keywords"]["premium_services"])
    p, pc = _sub(ps, sc["problem_signals"])
    y, yc = _sub(ys, sc["pay_signals"])
    w = sc["weights"]
    overall = (w["problem"] * p + w["pay"] * y) / (w["problem"] + w["pay"])
    call = overall >= th["call_min_overall"] and p >= th["call_min_problem"] and y >= th["call_min_pay"]
    return {
        "fit_score": round(overall, 1), "problem_score": round(p, 1), "pay_score": round(y, 1),
        "confidence": round((pc + yc) / 2, 2), "worth_a_call": call,
        "problem_signals": {k: None if v is None else round(v, 2) for k, v in ps.items()},
        "pay_signals": {k: None if v is None else round(v, 2) for k, v in ys.items()},
        "target_offer": sc["target_offer"],
        "provisional": True,
    }
