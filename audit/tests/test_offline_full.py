from unittest import mock
from audit import service
from audit.checks.full import run_full_only, run_operator_only
from audit.models import CheckResult
from .offline_guard import NetworkAttempt, OfflineTestCase


class FullGatingTests(OfflineTestCase):
    def test_full_only_skips_other_modes_without_calling_runner(self):
        for mode in ("free", "operator", ""):
            runner = mock.Mock()
            r = run_full_only(mode, "geogrid", runner)
            self.assertEqual("skipped", r.status); self.assertEqual("geogrid is full-audit only", r.reason)
            runner.assert_not_called()

    def test_full_only_runs_in_full(self):
        self.assertEqual(CheckResult("ok", {"a": 1}), run_full_only("full", "x", lambda: {"a": 1}))
        passthrough = CheckResult("couldnt_check", reason="r")
        self.assertIs(passthrough, run_full_only("full", "x", lambda: passthrough))

    def test_full_only_exception_becomes_couldnt_check(self):
        def boom(): raise KeyError("k")
        self.assertEqual("KeyError: 'k'", run_full_only("full", "x", boom).reason)
        def silent(): raise RuntimeError()
        self.assertEqual("RuntimeError: full-only check failed", run_full_only("full", "x", silent).reason)

    def test_network_attempt_in_runner_is_reported_not_leaked(self):
        import urllib.request
        r = run_full_only("full", "x", lambda: urllib.request.urlopen("https://example.com"))
        self.assertEqual("couldnt_check", r.status)

    def test_operator_only(self):
        runner = mock.Mock()
        for mode in ("free", "full"):
            r = run_operator_only(mode, runner)
            self.assertEqual("skipped", r.status)
            self.assertEqual({"reason": "operator-only adapter"}, r.data)  # reason lives in data, not .reason
            self.assertIsNone(r.reason)
        runner.assert_not_called()
        self.assertEqual(CheckResult("ok", {"x": 1}), run_operator_only("operator", lambda: {"x": 1}))
        def boom(): raise ValueError("secret detail")
        r = run_operator_only("operator", boom)
        self.assertEqual("couldnt_check", r.status); self.assertIsNone(r.reason)


class ProviderGatingTests(OfflineTestCase):
    """collect_checks with html="" takes the live path; every provider is replaced by a fake here."""

    def setUp(self):
        super().setUp()
        service._cache.clear(); service._cost_log.clear()
        self.calls = []
        def rec(name, ret):
            def f(*a, **k): self.calls.append(name); return ret
            return f
        ok = CheckResult("ok", {"fake": True})
        patches = {
            "_fetch_html": rec("fetch_html", "<title>t</title><h1>x</h1>"),
            "fetch_pagespeed": rec("pagespeed", ok),
            "fetch_public_maps": rec("maps", ok),
            "_openrouter_models": rec("models", ["m:free"]),
            "check_mentions_with_fallback": rec("ai_mentions", ok),
            "full_audit_grid": rec("geogrid", ok),
            "run_unlighthouse": lambda mode, site: (self.calls.append("unlighthouse"), CheckResult("ok") if mode == "full" else CheckResult("skipped"))[1],
        }
        for name, fake in patches.items():
            p = mock.patch.object(service, name, fake); p.start(); self.addCleanup(p.stop)
        env = mock.patch.dict("os.environ", {"GOOGLE_PAGESPEED_API_KEY": "k"}); env.start(); self.addCleanup(env.stop)

    def request(self, mode):
        return service.parse_request({"mode": mode, "business": {"name": "Acme", "website": "acme.test", "city": "Austin",
                                      "state": "TX", "industry": "contractor"}, "answers": {} if mode == "operator" else {"q1": "often"}})

    def test_provided_html_makes_no_provider_calls(self):
        for mode in ("free", "full", "operator"):
            self.calls.clear()
            checks = service.collect_checks(self.request(mode), "<title>t</title>")
            self.assertEqual([], self.calls, mode)
            self.assertEqual({"seo", "signals"}, set(checks))

    def test_geogrid_and_unlighthouse_run_only_in_full(self):
        free = service.collect_checks(self.request("free"))
        self.assertNotIn("geogrid", self.calls); self.assertEqual("skipped", free["geogrid"]["status"])
        self.assertEqual("skipped", free["unlighthouse"]["status"])
        self.calls.clear()
        full = service.collect_checks(self.request("full"))
        self.assertIn("geogrid", self.calls); self.assertEqual("ok", full["geogrid"]["status"])
        self.assertEqual("ok", full["unlighthouse"]["status"])

    def test_operator_mode_skips_full_only_and_phantomreach(self):
        self.calls.clear()
        checks = service.collect_checks(self.request("operator"))
        self.assertNotIn("geogrid", self.calls)
        self.assertEqual("skipped", checks["geogrid"]["status"])
        self.assertEqual("skipped", checks["unlighthouse"]["status"])
        self.assertEqual("ok", checks["phantomreach"]["status"])  # operator adapter runs; run() overrides unless authorized

    def test_pagespeed_without_key_is_not_called(self):
        with mock.patch.dict("os.environ", {"GOOGLE_PAGESPEED_API_KEY": ""}):
            checks = service.collect_checks(self.request("free"))
        self.assertNotIn("pagespeed", self.calls)
        self.assertEqual("couldnt_check", checks["pagespeed"]["status"])

    def test_run_forces_phantomreach_skipped_unless_authorized(self):
        payload = {"mode": "operator", "business": {"name": "Acme", "website": "acme.test", "city": "Austin",
                   "state": "TX", "industry": "contractor"}, "operator_phantomreach": True}
        r = service.run(payload, "k", "k", html="")
        self.assertEqual("skipped", r["checks"]["phantomreach"]["status"])
        service._cache.clear()
        r = service.run(payload, "k", "k", html="", operator_authorized=True)
        self.assertEqual("ok", r["checks"]["phantomreach"]["status"])

    def test_provider_exception_is_contained(self):
        with mock.patch.object(service, "fetch_pagespeed", side_effect=RuntimeError("down")):
            checks = service.collect_checks(self.request("free"))
        self.assertEqual("couldnt_check", checks["pagespeed"]["status"])
        self.assertIn("RuntimeError", checks["pagespeed"]["reason"])

    def test_unmocked_provider_fails_the_test(self):
        # Without fakes the real transports hit the guard; _safe_check must not hide it as a pass for the guard itself.
        with self.assertRaises(NetworkAttempt):
            service._http_get("https://example.com")
