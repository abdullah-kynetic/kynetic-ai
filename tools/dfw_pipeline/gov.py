"""Government contract lookups: free USAspending and SAM.gov. Interface plus fixture; live is gated off."""
from .gate import require_live
from .normalize import norm_name


class GovLookup:
    def usaspending(self, name, state):
        raise NotImplementedError

    def sam(self, name, state):
        raise NotImplementedError


def lookup(gov, lead):
    """Both lookups; unavailable ones are recorded, never guessed. Matches need equal normalized name."""
    name, state = lead.get("name", ""), lead.get("state") or "TX"
    out = {}
    for src in ("usaspending", "sam"):
        try:
            r = getattr(gov, src)(name, state)
        except Exception as e:  # lookup failure must not stop the pipeline
            r = {"status": "unavailable", "reason": "lookup error: %s" % type(e).__name__}
        out[src] = r
    return out


class FixtureGov(GovLookup):
    def __init__(self, fx):
        self.fx = fx

    def _get(self, src, name):
        data = self.fx.get(src, {})
        if data.get("_unavailable"):
            return {"status": "unavailable", "reason": data["_unavailable"]}
        for k, v in data.items():
            if not k.startswith("_") and norm_name(k) == norm_name(name):
                return {"status": "ok", "records": v}
        return {"status": "ok", "records": []}

    def usaspending(self, name, state):
        return self._get("usaspending", name)

    def sam(self, name, state):
        return self._get("sam", name)


class LiveGov(GovLookup):
    def __init__(self, cfg):
        require_live(cfg, "LiveGov")
        raise NotImplementedError("live USAspending/SAM.gov wiring waits for approval (SAM.gov needs a free API key in env)")
