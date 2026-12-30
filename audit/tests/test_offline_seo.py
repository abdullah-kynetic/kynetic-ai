from audit.checks.seo import inspect_html
from .offline_guard import OfflineTestCase


class SeoTests(OfflineTestCase):
    def test_full_page(self):
        html = ('<html><head><title> Acme Roofing </title><script type="application/ld+json">{}</script>'
                '</head><body><h1>A</h1><h1>B</h1><p>Call us today</p></body></html>')
        r = inspect_html(html)
        self.assertEqual("ok", r.status)
        self.assertEqual({"title": "Acme Roofing", "h1_count": 2, "schema": True, "indexable": True,
                          "has_contact_signal": True}, r.data)

    def test_empty_and_bare_html(self):
        r = inspect_html("")
        self.assertEqual("ok", r.status)
        self.assertEqual({"title": "", "h1_count": 0, "schema": False, "indexable": True,
                          "has_contact_signal": False}, r.data)

    def test_noindex(self):
        self.assertFalse(inspect_html('<meta name="ROBOTS" content="NoIndex, follow">').data["indexable"])
        self.assertTrue(inspect_html('<meta name="robots" content="index,follow">').data["indexable"])

    def test_blocked_markers(self):
        for marker in ("CAPTCHA", "Unusual traffic", "Access Denied"):
            r = inspect_html(f"<html><title>{marker}</title></html>")
            self.assertEqual("couldnt_check", r.status)
            self.assertEqual({}, r.data)

    def test_marker_in_legit_copy_is_flagged_current_behavior(self):
        self.assertEqual("couldnt_check", inspect_html("<p>We deny nothing. Access denied is a movie.</p>").status)

    def test_later_robots_meta_overwrites_noindex_current_behavior(self):
        html = '<meta name="robots" content="noindex"><meta name="robots" content="index">'
        self.assertTrue(inspect_html(html).data["indexable"])

    def test_googlebot_noindex_not_detected_current_behavior(self):
        self.assertTrue(inspect_html('<meta name="googlebot" content="noindex">').data["indexable"])

    def test_json_ld_text_counts_as_contact_signal_current_behavior(self):
        html = '<script type="application/ld+json">{"potentialAction":"book"}</script>'
        self.assertTrue(inspect_html(html).data["has_contact_signal"])

    def test_malformed_html_does_not_raise(self):
        self.assertIn(inspect_html("<h1><title></h1><<meta name=").status, ("ok", "couldnt_check"))
