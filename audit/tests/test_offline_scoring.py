from audit.scoring import PROBLEMS, findings, score
from .offline_guard import OfflineTestCase


def by_name(result):
    return {p["name"]: p for p in result["problems"]}


class ScoringTests(OfflineTestCase):
    def test_empty_answers_score_zero_and_pad_findings(self):
        result = score({})
        self.assertEqual(0, result["overall_score"])
        self.assertEqual(len(PROBLEMS), len(result["problems"]))
        self.assertEqual(["More evidence is needed before recommending a system."] * 3, findings(result))

    def test_deterministic_and_ties_sorted_by_name(self):
        a, b = score({"q1": "150+", "q3": "not sure"}), score({"q3": "not sure", "q1": "150+"})
        self.assertEqual(a, score({"q1": "150+", "q3": "not sure"}))
        strip = lambda r: [(p["name"], p["score"], sorted(p["evidence"])) for p in r["problems"]]
        self.assertEqual(strip(a), strip(b))  # evidence order follows answer insertion order
        names = [p["name"] for p in score({})["problems"]]
        self.assertEqual(sorted(PROBLEMS), names)

    def test_severity_buckets_and_confidence(self):
        p = by_name(score({"q2": "150+"}))["Losing leads"]
        self.assertEqual(1.0, p["severity"]); self.assertAlmostEqual(5.0, p["score"])  # 10 * 0.5 / 1.0
        p = by_name(score({"q2": "next day"}))["Losing leads"]
        self.assertEqual(0.7, p["severity"])
        p = by_name(score({"q2": "20-50"}))["Losing leads"]
        self.assertEqual(0.35, p["severity"])
        two = by_name(score({"q1": "often", "q2": "often"}))["Losing leads"]
        self.assertAlmostEqual(10.0, two["score"])  # two evidence -> full confidence

    def test_effort_weighting(self):
        r = by_name(score({"q1": "150+", "q3": "150+"}))
        self.assertAlmostEqual(10 / 1.5, r["Not converting"]["score"], places=3)
        self.assertEqual(1.5, r["Not converting"]["effort"])
        self.assertEqual(1.0, r["Bad or no data"]["effort"])

    def test_unknown_question_ignored_and_max_severity_kept(self):
        self.assertEqual(0, score({"q99": "150+"})["overall_score"])
        r = by_name(score({"q1": "often", "q2": "20-50"}))["Losing leads"]
        self.assertEqual(1.0, r["severity"])

    def test_overall_capped_at_100(self):
        answers = {f"q{i}": "150+" for i in range(1, 7)}
        self.assertLessEqual(score(answers)["overall_score"], 100)

    def test_not_indexable_site_adds_found_problem(self):
        checks = {"seo": {"status": "ok", "data": {"indexable": False}}}
        r = by_name(score({}, checks))["Not getting found"]
        self.assertEqual(["site: not indexable"], r["evidence"])
        self.assertAlmostEqual(10 * 0.5 / 1.5, r["score"], places=3)

    def test_non_ok_or_indexable_seo_adds_nothing(self):
        for seo in ({"status": "couldnt_check"}, {"status": "ok", "data": {"indexable": True}},
                    {"status": "ok", "data": {}}, {"status": "skipped", "data": {"indexable": False}}):
            self.assertEqual([], by_name(score({}, {"seo": seo}))["Not getting found"]["evidence"])

    def test_pagespeed_data_does_not_affect_score_current_behavior(self):
        checks = {"pagespeed": {"status": "ok", "data": {"performance_score": 5}}}
        self.assertEqual(score({"q1": "150+"}), score({"q1": "150+"}, checks))

    def test_section_scores_automated_always_zero_current_behavior(self):
        r = score({"q1": "150+"}, {"seo": {"status": "ok", "data": {"indexable": False}}})
        self.assertEqual(0, r["section_scores"]["automated"])
        self.assertEqual(r["overall_score"], r["section_scores"]["questions"])

    def test_findings_top_three_with_evidence(self):
        r = score({"q1": "150+", "q2": "often", "q3": "not sure", "q4": "often", "q5": "often"})
        out = findings(r)
        self.assertEqual(3, len(out))
        self.assertTrue(all(x.endswith(".") for x in out))

    def test_rarely_is_scored_high_severity_current_behavior(self):
        # "rarely" is treated as worst-case regardless of the question's polarity.
        self.assertEqual(1.0, by_name(score({"q6": "rarely"}))["No repeat or referral business"]["severity"])
