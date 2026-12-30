import json
import urllib.error
from io import BytesIO
from urllib.parse import parse_qs, urlparse
from audit.checks.pagespeed import build_pagespeed_url, fetch_pagespeed, normalize_target
from .offline_guard import OfflineTestCase


def payload(perf=0.9, seo=0.8, acc=0.7, bp=0.6, audits=None):
    cat = lambda s: {"score": s}
    return json.dumps({"lighthouseResult": {"categories": {
        "performance": cat(perf), "seo": cat(seo), "accessibility": cat(acc), "best-practices": cat(bp)},
        "audits": audits if audits is not None else {}}}).encode()


class Transport:
    def __init__(self, *responses):
        self.responses, self.urls = list(responses), []

    def __call__(self, url):
        self.urls.append(url)
        r = self.responses.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


class PageSpeedTests(OfflineTestCase):
    def test_normalize_and_url(self):
        self.assertEqual("https://acme.test/", normalize_target(" acme.test "))
        self.assertEqual("http://acme.test/a/?x=1", normalize_target("HTTP://acme.test/a?x=1#frag"))
        q = parse_qs(urlparse(build_pagespeed_url("acme.test", "K")).query)
        self.assertEqual(["mobile"], q["strategy"])
        self.assertEqual(["performance", "seo", "accessibility", "best-practices"], q["category"])

    def test_no_key_never_calls_transport(self):
        t = Transport()
        r = fetch_pagespeed("acme.test", "", t)
        self.assertEqual("couldnt_check", r.status); self.assertEqual([], t.urls)

    def test_success_scores_and_metrics(self):
        audits = {"largest-contentful-paint": {"numericValue": 5500}, "cumulative-layout-shift": {"numericValue": 0.1}}
        r = fetch_pagespeed("acme.test", "K", Transport((200, payload(audits=audits))))
        self.assertEqual("ok", r.status)
        self.assertEqual({"performance": 90, "seo": 80, "accessibility": 70, "best-practices": 60}, r.data["scores"])
        self.assertEqual(5500, r.data["lcp_ms"]); self.assertIsNone(r.data["inp_ms"])
        self.assertNotIn("category_status", r.data)

    def test_missing_non_performance_category_is_couldnt_check(self):
        r = fetch_pagespeed("acme.test", "K", Transport((200, payload(seo=None))))
        self.assertEqual("couldnt_check", r.status)
        self.assertIn("missing seo score", r.reason)

    def test_missing_performance_retries_then_marks_category(self):
        sleeps = []
        t = Transport((200, payload(perf=None)), (200, payload(perf=None)))
        r = fetch_pagespeed("acme.test", "K", t, sleep=sleeps.append)
        self.assertEqual(2, len(t.urls)); self.assertEqual([2.0], sleeps)
        self.assertEqual("ok", r.status)
        self.assertIsNone(r.data["performance_score"]); self.assertIsNone(r.data["scores"]["performance"])
        self.assertEqual("couldnt_check", r.data["category_status"]["performance"]["status"])
        self.assertEqual("couldnt_check", r.data["performance"]["status"])
        self.assertEqual(80, r.data["scores"]["seo"])

    def test_missing_performance_recovers_on_retry(self):
        r = fetch_pagespeed("acme.test", "K", Transport((200, payload(perf=None)), (200, payload())), sleep=lambda _: None)
        self.assertEqual(90, r.data["performance_score"])

    def test_bool_and_string_scores_rejected(self):
        for bad in (True, "0.9"):
            r = fetch_pagespeed("acme.test", "K", Transport((200, payload(seo=bad))))
            self.assertEqual("couldnt_check", r.status)

    def test_retry_on_429_and_500_then_give_up(self):
        sleeps = []
        t = Transport((429, b"{}"), (200, payload()))
        self.assertEqual("ok", fetch_pagespeed("a.test", "K", t, sleep=sleeps.append).status)
        self.assertEqual([0.1], sleeps)
        t = Transport((503, b"{}"), (503, b"{}"))
        r = fetch_pagespeed("a.test", "K", t, sleep=lambda _: None)
        self.assertEqual("couldnt_check", r.status); self.assertIn("HTTP 503", r.reason)

    def test_client_error_detail_and_no_retry(self):
        t = Transport((403, json.dumps({"error": {"message": "quota"}}).encode()))
        r = fetch_pagespeed("a.test", "K", t)
        self.assertEqual(1, len(t.urls)); self.assertEqual("PageSpeed HTTP 403: quota", r.reason)
        self.assertEqual("PageSpeed HTTP 400: HTTP error", fetch_pagespeed("a.test", "K", Transport((400, b"<html>"))).reason)

    def test_http_error_exception(self):
        err = urllib.error.HTTPError("u", 404, "nf", {}, BytesIO(b'{"error":{"message":"nope"}}'))
        r = fetch_pagespeed("a.test", "K", Transport(err))
        self.assertEqual("PageSpeed HTTP 404: nope", r.reason)

    def test_api_key_redacted_in_failure_reason(self):
        r = fetch_pagespeed("a.test", "SECRETKEY", Transport(OSError("failed https://x?key=SECRETKEY")))
        self.assertEqual("couldnt_check", r.status)
        self.assertNotIn("SECRETKEY", r.reason); self.assertIn("[redacted]", r.reason)

    def test_bad_bodies_are_couldnt_check(self):
        for body in (b"not json", b'{"lighthouseResult":{}}', b'{"lighthouseResult":{"audits":{},"categories":[]}}'):
            self.assertEqual("couldnt_check", fetch_pagespeed("a.test", "K", Transport((200, body))).status, body)

    def test_json_array_body_raises_attribute_error_current_behavior(self):
        # DEFECT: valid JSON that is not an object escapes the except clause (AttributeError); service._safe_check contains it.
        with self.assertRaises(AttributeError):
            fetch_pagespeed("a.test", "K", Transport((200, b"[]")))

    def test_non_bytes_transport_result_is_couldnt_check(self):
        self.assertEqual("couldnt_check", fetch_pagespeed("a.test", "K", Transport(12345)).status)

    def test_file_like_response(self):
        class R:
            status = 200
            def read(self): return payload()
        self.assertEqual("ok", fetch_pagespeed("a.test", "K", Transport(R())).status)
