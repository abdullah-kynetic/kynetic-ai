"""Owner email find/verify behind an interface. Only routes explicitly confirmed free (name ends ':free', cost 0)."""
from .gate import require_live


class TregQuote:
    def __init__(self, route, cost_usd, confirmed_free):
        self.route, self.cost_usd, self.confirmed_free = route, cost_usd, confirmed_free


class TregBackend:
    """Interface. quote() must not spend anything. call() may only be invoked after a free confirmation."""
    def quote(self, route):
        raise NotImplementedError

    def call(self, route, payload):
        raise NotImplementedError


class FreeOnlyTreg:
    def __init__(self, backend, find_route="emailfinder:free", verify_route="emailverify:free"):
        self.backend, self.find_route, self.verify_route = backend, find_route, verify_route
        self.refused = []

    def _allowed(self, route):
        if not route.endswith(":free"):
            self.refused.append((route, "route name not :free"))
            return False
        q = self.backend.quote(route)
        if q is None or not q.confirmed_free or q.cost_usd != 0:
            self.refused.append((route, "cost unknown or not confirmed free"))
            return False
        return True

    def owner_email(self, owner_name, domain):
        """Returns {"status": found|unavailable, "email", "verified", "reason"}. Never raises on refusal."""
        if not owner_name or not domain:
            return {"status": "unavailable", "email": None, "verified": False, "reason": "missing owner name or domain"}
        if not self._allowed(self.find_route):
            return {"status": "unavailable", "email": None, "verified": False, "reason": "find route not confirmed :free"}
        found = self.backend.call(self.find_route, {"name": owner_name, "domain": domain})
        email = (found or {}).get("email")
        if not email:
            return {"status": "unavailable", "email": None, "verified": False, "reason": "no result from free find"}
        if not self._allowed(self.verify_route):
            return {"status": "found_unverified", "email": email, "verified": False, "reason": "verify route not confirmed :free"}
        ok = bool((self.backend.call(self.verify_route, {"email": email}) or {}).get("valid"))
        return {"status": "found" if ok else "found_unverified", "email": email, "verified": ok,
                "reason": "" if ok else "free verify did not confirm"}


class FixtureTreg(TregBackend):
    def __init__(self, fx):
        self.fx, self.calls = fx, []

    def quote(self, route):
        q = self.fx.get("quotes", {}).get(route)
        return TregQuote(route, q.get("cost_usd"), q.get("confirmed_free", False)) if q else None

    def call(self, route, payload):
        self.calls.append(route)
        if route.startswith("emailfinder"):
            return {"email": self.fx.get("emails", {}).get(payload["domain"])}
        return {"valid": payload["email"] in self.fx.get("valid", [])}


class LiveTreg(TregBackend):
    def __init__(self, cfg):
        require_live(cfg, "LiveTreg")
        raise NotImplementedError("live Treg wiring waits for Abdullah's confirmation of which routes are :free")
