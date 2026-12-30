import unittest
from dfw_pipeline import normalize as n, filters as f
from .base import NoNetwork, load_cfg


class T(NoNetwork):
    def test_domain_variants_one_lead(self):
        recs = [
            {"name": "Example Kitchens LLC", "website": "https://www.example.test", "address": "1 Main St, Plano, TX 75024", "source": "search"},
            {"name": "Example Kitchens", "website": "example.test/", "address": "1 Main Street Suite 4, Plano, TX", "source": "maps", "phone": "(214) 555-0100"},
            {"name": "Other Remodel", "website": "other.test", "address": "9 Oak Ave, Irving, TX", "source": "maps"},
        ]
        out = n.dedupe(recs)
        self.assertEqual(len(out), 2)
        ex = [l for l in out if l["domain"] == "example.test"][0]
        self.assertEqual(len(ex["sources"]), 2)
        self.assertEqual(ex["phone"], "(214) 555-0100")

    def test_place_id_and_name_addr(self):
        recs = [{"place_id": "P1", "name": "A Co", "source": "maps"}, {"place_id": "P1", "name": "A Company", "source": "web"},
                {"name": "Bob's Remodeling, Inc.", "address": "5 Elm Street", "source": "a"},
                {"name": "Bobs Remodeling", "address": "5 Elm St.", "source": "b"}]
        self.assertEqual(len(n.dedupe(recs)), 2)

    def test_aggregator_domain_not_identity(self):
        recs = [{"name": "A", "website": "https://yelp.com/biz/a"}, {"name": "B", "website": "https://yelp.com/biz/b"}]
        self.assertEqual(len(n.dedupe(recs)), 2)

    def test_am1_variants(self):
        cfg = load_cfg()
        for nm in ["AM-1 Roofing", "AM 1 Roofing & Construction", "AM1 Roofing", "A.M. 1 Roofing", "Am One Roofing LLC", "am-1roofing"]:
            self.assertEqual(f.exclusion_reason({"name": nm, "state": "TX"}, cfg), "am1_roofing", nm)
        self.assertEqual(f.exclusion_reason({"name": "X", "website": "https://www.am1roofing.test"}, cfg), "am1_roofing")
        self.assertIsNone(f.exclusion_reason({"name": "Team 1 Remodeling", "state": "TX"}, cfg))
        self.assertIsNone(f.exclusion_reason({"name": "Dream One Roofing", "state": "TX"}, cfg))

    def test_state_exclusion(self):
        cfg = load_cfg()
        self.assertEqual(f.exclusion_reason({"name": "A", "state": "FL"}, cfg), "state_FL")
        self.assertEqual(f.exclusion_reason({"name": "A", "address": "3 Bay Rd, Tulsa, OK 74103"}, cfg), "state_OK")
        self.assertEqual(f.exclusion_reason({"name": "A", "address": "3 Bay Rd, Miami, Florida"}, cfg), "state_name")
        self.assertIsNone(f.exclusion_reason({"name": "A", "address": "3 Bay Rd, Plano, TX 75024"}, cfg))

    def test_trade_screen(self):
        cfg = load_cfg()
        self.assertEqual(f.trade_reason({"name": "Acme Commercial Construction", "category": "commercial construction"}, cfg), "commercial_only")
        self.assertEqual(f.trade_reason({"name": "Joe's Plumbing"}, cfg), "unrelated_trade")
        self.assertIsNone(f.trade_reason({"name": "Smith Kitchen & Bath Remodeling"}, cfg))
        self.assertEqual(f.trade_reason({"name": "Zed Widgets"}, cfg), "not_remodeling")


if __name__ == "__main__":
    unittest.main()
