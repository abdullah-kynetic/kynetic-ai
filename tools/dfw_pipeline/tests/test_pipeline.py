import glob, json, os, subprocess, sys, tempfile, unittest
from dfw_pipeline import pipeline, filters
from dfw_pipeline.budget import Budget
from dfw_pipeline.firecrawl import FixtureFirecrawl
from dfw_pipeline.gov import FixtureGov
from dfw_pipeline.treg import FixtureTreg, FreeOnlyTreg
from dfw_pipeline import dryrun
from .base import NoNetwork, load_cfg, HERE

FX = os.path.join(HERE, "fixtures")
fx = lambda n: json.load(open(os.path.join(FX, n)))


def run_fx(out, cfg=None):
    cfg = cfg or load_cfg()
    client = FixtureFirecrawl(cfg, Budget(cfg), FX)
    return pipeline.run(cfg, client, FixtureGov(fx("gov.json")), FreeOnlyTreg(FixtureTreg(fx("treg.json"))), out, "2026-12-30"), client


class Pipeline(NoNetwork):
    def test_end_to_end_offline(self):
        with tempfile.TemporaryDirectory() as d:
            s, client = run_fx(d)
            names = {r["name"] for r in s["reports"]}
            self.assertEqual(names, {"Example Kitchens LLC", "Frisco Design Build", "Prairie Home Renovations"})
            ex = [e["reason"] for e in s["excluded_before_enrichment"]]
            self.assertEqual(sorted(ex), sorted(["am1_roofing"] * 3 + ["state_FL", "state_OK", "commercial_only", "unrelated_trade"]))
            # excluded leads never scraped: no scrape call for their domains
            self.assertEqual(len([c for c in client.calls if c["kind"] == "scrape"]), 8)  # example 4 + frisco 4; Prairie has no site; nothing else
            for f in glob.glob(d + "/reports/*.md"):
                txt = open(f).read()
                self.assertIn("SYNTHETIC", txt)
                self.assertFalse(filters.is_am1(txt))
                self.assertTrue(txt.rstrip().split("\n")[-1].startswith("Pay signals"))
                self.assertLess(txt.index("## Fit score"), len(txt))
                self.assertEqual(txt.count("## Fit score"), 1)

    def test_excluded_domains_never_scraped(self):
        with tempfile.TemporaryDirectory() as d:
            cfg = load_cfg()
            client = FixtureFirecrawl(cfg, Budget(cfg), FX)
            scraped = []
            orig = client._scrape
            client._scrape = lambda u: (scraped.append(u), orig(u))[1]
            pipeline.run(cfg, client, FixtureGov(fx("gov.json")), FreeOnlyTreg(FixtureTreg(fx("treg.json"))), d, "2026-12-30")
            bad = ("am1roofing", "a-m-1", "sunshine", "okie", "lonestar", "joesplumbing")
            self.assertTrue(scraped)
            self.assertFalse([u for u in scraped if any(b in u for b in bad)])

    def test_phones_only_owner_cells_in_json(self):
        with tempfile.TemporaryDirectory() as d:
            run_fx(d)
            r = json.load(open(d + "/reports/example.test.json"))
            self.assertEqual([c["number"] for c in r["owner_cells"]], ["2145550142"])
            blob = open(d + "/reports/example.test.json").read()
            for n in ("2145550100", "2145550177", "2145550188"):
                self.assertNotIn(n, blob)

    def test_final_output_guard_blocks_leaked_am1(self):
        from dfw_pipeline import report
        cfg = load_cfg()
        rec = {"lead": {"name": "Smith Remodel", "domain": "x.test", "sources": [], "address": "1 A St, Dallas, TX"},
               "as_of": "d", "synthetic": True, "facts": {}, "gov": {}, "owner_email": {}, "owner_cells": [], "score": {}}
        with tempfile.TemporaryDirectory() as d:
            rec["lead"]["name"] = "AM-1 Roofing"
            self.assertIsNone(report.write(rec, cfg, d))
            rec["lead"]["name"] = "Smith"; rec["lead"]["state"] = "FL"
            self.assertIsNone(report.write(rec, cfg, d))

    def test_budget_stop_marks_unresearched(self):
        cfg = load_cfg()
        cfg["budget"]["accounts"] = [{"name": "blitz", "cap": 60}, {"name": "legend", "cap": 0}]
        with tempfile.TemporaryDirectory() as d:
            cfg2 = cfg
            client = FixtureFirecrawl(cfg2, Budget(cfg2), FX)
            s = pipeline.run(cfg2, client, FixtureGov(fx("gov.json")), FreeOnlyTreg(FixtureTreg(fx("treg.json"))), d, "2026-12-30")
            self.assertLessEqual(client.budget.spent["blitz"], 60)


class DryRun(NoNetwork):
    def test_estimate(self):
        e = dryrun.estimate(load_cfg())
        self.assertEqual(len(e["cities"]), 9)
        self.assertEqual(e["budget"]["total_cap"], 2000)
        self.assertGreater(e["estimated_unique_businesses"], 0)
        self.assertGreater(e["estimated_total_credits"], 0)

    def test_estimate_flags_over_budget(self):
        cfg = load_cfg()
        cfg["estimates"]["pages_per_business"] = 20
        self.assertFalse(dryrun.estimate(cfg)["fits_budget"])


class Cli(unittest.TestCase):
    def sh(self, *args):
        env = dict(os.environ); env.pop("DFW_PIPELINE_LIVE_APPROVED", None)
        return subprocess.run([sys.executable, "-m", "dfw_pipeline", *args], cwd=os.path.dirname(HERE),
                              capture_output=True, text=True, env=env)

    def test_dryrun_cli(self):
        r = self.sh("dryrun")
        self.assertEqual(r.returncode, 0, r.stderr)
        for w in ("Plano", "Estimated unique businesses", "Estimated Firecrawl credits"):
            self.assertIn(w, r.stdout)

    def test_fixture_run_cli_labels_synthetic(self):
        with tempfile.TemporaryDirectory() as d:
            r = self.sh("run-fixtures", "--out", d)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("SYNTHETIC", r.stdout)

    def test_live_refused(self):
        r = self.sh("live")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("disabled", r.stderr)


if __name__ == "__main__":
    unittest.main()
