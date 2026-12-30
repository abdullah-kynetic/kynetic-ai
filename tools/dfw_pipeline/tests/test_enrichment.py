import json, os, unittest
from dfw_pipeline import phones, treg, gov, scoring
from dfw_pipeline.analysis import HeuristicAnalyzer
from .base import NoNetwork, load_cfg, HERE

FX = os.path.join(HERE, "fixtures")
fx = lambda n: json.load(open(os.path.join(FX, n)))


class Phones(NoNetwork):
    def test_only_owner_cell_kept(self):
        text = "Office: 214-555-0100\nDana Whitfield (owner) cell: 214-555-0142\nEstimator Mike mobile 214-555-0177\nSomeone 214-555-0188"
        kept, disc = phones.extract_owner_cells(text, "Dana Whitfield", "u", "2026-12-30")
        self.assertEqual([k["number"] for k in kept], ["2145550142"])
        self.assertEqual(sum(disc.values()), 3)

    def test_no_owner_name_keeps_nothing(self):
        kept, _ = phones.extract_owner_cells("Owner cell 214-555-0142", None, "u", "d")
        self.assertEqual(kept, [])

    def test_employee_line_with_owner_name_rejected(self):
        kept, _ = phones.extract_owner_cells("Dana Whitfield's project manager cell 214-555-0142", "Dana Whitfield", "u", "d")
        self.assertEqual(kept, [])


class Treg(NoNetwork):
    def mk(self, **kw):
        return treg.FreeOnlyTreg(treg.FixtureTreg(fx("treg.json")), **kw)

    def test_free_find_and_verify(self):
        t = self.mk()
        r = t.owner_email("Dana Whitfield", "example.test")
        self.assertEqual((r["status"], r["verified"]), ("found", True))

    def test_paid_route_refused(self):
        t = self.mk(find_route="emailfinder.paid")
        r = t.owner_email("Dana Whitfield", "example.test")
        self.assertEqual(r["status"], "unavailable")
        self.assertEqual(t.backend.calls, [])          # never invoked

    def test_unknown_cost_route_refused(self):
        t = self.mk(find_route="mystery:free")          # named :free but no confirmed quote
        self.assertEqual(t.owner_email("A B", "x.test")["status"], "unavailable")
        self.assertEqual(t.backend.calls, [])

    def test_unconfirmed_verify_leaves_unverified(self):
        t = self.mk(verify_route="emailverify.paid")
        r = t.owner_email("Dana Whitfield", "example.test")
        self.assertEqual((r["status"], r["verified"]), ("found_unverified", False))
        self.assertEqual(t.backend.calls, ["emailfinder:free"])

    def test_live_treg_disabled(self):
        from dfw_pipeline.gate import LiveDisabled
        with self.assertRaises(LiveDisabled):
            treg.LiveTreg(load_cfg())


class Gov(NoNetwork):
    def test_unavailable_recorded(self):
        g = gov.lookup(gov.FixtureGov(fx("gov.json")), {"name": "Frisco Design Build"})
        self.assertEqual(g["sam"]["status"], "unavailable")
        self.assertEqual(len(g["usaspending"]["records"]), 1)

    def test_lookup_error_is_unavailable(self):
        class Bad(gov.GovLookup):
            def usaspending(self, n, s): raise RuntimeError("x")
            def sam(self, n, s): return {"status": "ok", "records": []}
        g = gov.lookup(Bad(), {"name": "A"})
        self.assertEqual(g["usaspending"]["status"], "unavailable")


class Scoring(NoNetwork):
    def test_unknown_facts_do_not_score_and_lower_confidence(self):
        cfg = load_cfg()
        a = HeuristicAnalyzer(cfg, "2026-12-30").analyze({"name": "X"}, {})
        s = scoring.score(a, {}, cfg)
        self.assertEqual(s["fit_score"], 0.0)
        self.assertEqual(s["confidence"], 0.0)
        self.assertFalse(s["worth_a_call"])

    def test_weights_come_from_config(self):
        cfg = load_cfg()
        pages = {"home": {"url": "u", "markdown": "residential homeowner remodel 20 employees", "html": "<html></html>"}}
        a = HeuristicAnalyzer(cfg, "2026-12-30").analyze({"review_count": 200}, pages)
        s1 = scoring.score(a, {}, cfg)["fit_score"]
        cfg["scoring"]["weights"] = {"problem": 1.0, "pay": 0.0}
        s2 = scoring.score(a, {}, cfg)["fit_score"]
        self.assertNotEqual(s1, s2)

    def test_scores_in_range(self):
        cfg = load_cfg()
        pages = {"home": {"url": "u", "markdown": "residential", "html": "<html></html>"}}
        s = scoring.score(HeuristicAnalyzer(cfg, "2026-12-30").analyze({}, pages), {}, cfg)
        self.assertTrue(0 <= s["fit_score"] <= 10)


class Analysis(NoNetwork):
    def test_speed_to_reply_unknown_without_reviews(self):
        a = HeuristicAnalyzer(load_cfg(), "2026-12-30").analyze({"name": "X"}, {})
        self.assertEqual(a["speed_to_reply"]["status"], "unknown")
        self.assertIn("no one was contacted", a["speed_to_reply"]["note"])


if __name__ == "__main__":
    unittest.main()
