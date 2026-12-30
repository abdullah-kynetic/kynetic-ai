"""Hard Firecrawl credit budget. Only blitz then legend, 1,000 credits each. No other account, ever."""
import json, os

HARD_CAPS = {"blitz": 1000, "legend": 1000}
ORDER = ["blitz", "legend"]
FORBIDDEN = {"kynetic", "josh", "5454"}


class BudgetExceeded(Exception):
    pass


class ForbiddenAccount(Exception):
    pass


def validate_budget_config(cfg):
    accts = cfg["budget"]["accounts"]
    names = [a["name"] for a in accts]
    for a in accts:
        if a["name"].lower() in FORBIDDEN:
            raise ForbiddenAccount(a["name"])
        if a["name"] not in HARD_CAPS:
            raise ForbiddenAccount(a["name"])
        if a["cap"] > HARD_CAPS[a["name"]]:
            raise BudgetExceeded("config cap %s above hard cap for %s" % (a["cap"], a["name"]))
    if names != [n for n in ORDER if n in names]:
        raise ForbiddenAccount("accounts must be ordered blitz then legend")
    return {a["name"]: a["cap"] for a in accts}


class Budget:
    """Reserve credits before every call. A call that would pass a cap is refused, not attempted."""

    def __init__(self, cfg, ledger_path=None):
        self.caps = validate_budget_config(cfg)
        self.ledger_path = ledger_path
        self.spent = {n: 0 for n in self.caps}
        if ledger_path and os.path.exists(ledger_path):
            with open(ledger_path) as f:
                prev = json.load(f)
            for n in self.spent:
                self.spent[n] = int(prev.get(n, 0))

    def remaining(self, name):
        return self.caps[name] - self.spent[name]

    def total_remaining(self):
        return sum(self.remaining(n) for n in self.caps)

    def reserve(self, credits, account=None):
        """Pick the account for a call. Blitz first; legend only when blitz cannot cover the call."""
        if account is not None:
            if account.lower() in FORBIDDEN or account not in self.caps:
                raise ForbiddenAccount(account)
            order = [account]
        else:
            order = [n for n in ORDER if n in self.caps]
        for n in order:
            if self.remaining(n) >= credits:
                self.spent[n] += credits
                self._save()
                return n
        raise BudgetExceeded("need %d credits; remaining %s" % (credits, {n: self.remaining(n) for n in self.caps}))

    def refund(self, account, credits):
        self.spent[account] = max(0, self.spent[account] - credits)
        self._save()

    def _save(self):
        if self.ledger_path:
            os.makedirs(os.path.dirname(self.ledger_path), exist_ok=True)
            with open(self.ledger_path, "w") as f:
                json.dump(self.spent, f)

    def snapshot(self):
        return {n: {"cap": self.caps[n], "spent": self.spent[n], "remaining": self.remaining(n)} for n in self.caps}
