import json, os, tempfile, unittest
from dfw_pipeline.budget import Budget, BudgetExceeded, ForbiddenAccount, validate_budget_config
from dfw_pipeline.firecrawl import FixtureFirecrawl, LiveFirecrawl
from dfw_pipeline.gate import LiveDisabled
from dfw_pipeline import discovery
from .base import NoNetwork, load_cfg, HERE


class T(NoNetwork):
    def test_forbidden_and_caps(self):
        cfg = load_cfg()
        for bad in ("kynetic", "josh", "5454", "other"):
            c = json.loads(json.dumps(cfg)); c["budget"]["accounts"].append({"name": bad, "cap": 10})
            with self.assertRaises(ForbiddenAccount):
                validate_budget_config(c)
        c = json.loads(json.dumps(cfg)); c["budget"]["accounts"][0]["cap"] = 1001
        with self.assertRaises(BudgetExceeded):
            validate_budget_config(c)
        b = Budget(cfg)
        with self.assertRaises(ForbiddenAccount):
            b.reserve(1, account="josh")

    def test_blitz_then_legend_then_stop(self):
        b = Budget(load_cfg())
        self.assertEqual(b.reserve(990), "blitz")
        self.assertEqual(b.reserve(20), "legend")   # blitz has 10 left, cannot cover 20
        self.assertEqual(b.reserve(10), "blitz")
        self.assertEqual(b.reserve(980), "legend")
        self.assertEqual(b.total_remaining(), 0)
        with self.assertRaises(BudgetExceeded):
            b.reserve(1)
        self.assertEqual(b.spent, {"blitz": 1000, "legend": 1000})

    def test_ledger_persists(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "l.json")
            Budget(load_cfg(), p).reserve(300)
            self.assertEqual(Budget(load_cfg(), p).remaining("blitz"), 700)

    def test_live_disabled(self):
        cfg = load_cfg()
        with self.assertRaises(LiveDisabled):
            LiveFirecrawl(cfg, Budget(cfg))
        cfg["live"]["enabled"] = True
        with self.assertRaises(LiveDisabled):  # still no approval env
            LiveFirecrawl(cfg, Budget(cfg))

    def test_discovery_fixture_stops_at_budget(self):
        cfg = load_cfg()
        cfg["budget"]["accounts"] = [{"name": "blitz", "cap": 6}, {"name": "legend", "cap": 0}]
        client = FixtureFirecrawl(cfg, Budget(cfg), os.path.join(HERE, "fixtures"))
        kept, dropped, raw, stopped = discovery.discover(cfg, client, ["Plano"])
        self.assertIsNotNone(stopped)
        self.assertLessEqual(client.budget.spent["blitz"], 6)


if __name__ == "__main__":
    unittest.main()
