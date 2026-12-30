import sys
import tempfile
import types
from pathlib import Path
from unittest import mock
from audit.checks.pagespeed import fetch_pagespeed
from audit.pdf.render import render_pdf
from audit.pdf.teaser import render_html
from audit.scoring import findings, score
from .offline_guard import OfflineTestCase

EVIL = '<script>alert("x")</script> & <b>Roofing</b>'


class FakePlaywright:
    """Stands in for playwright.sync_api; records calls and never launches a browser."""
    def __init__(self):
        self.html = self.pdf_path = self.launch_kwargs = None
        outer = self
        class Page:
            def set_content(s, html, **kw): outer.html = html
            def pdf(s, path, **kw): outer.pdf_path = path; Path(path).write_bytes(b"%PDF-fake")
        class Browser:
            def new_page(s): return Page()
            def close(s): outer.closed = True
        class Chromium:
            def launch(s, **kw): outer.launch_kwargs = kw; return Browser()
        class Ctx:
            chromium = Chromium()
            def __enter__(s): return s
            def __exit__(s, *a): return False
        self.module = types.ModuleType("playwright.sync_api")
        self.module.sync_playwright = lambda: Ctx()

    def install(self, case):
        pkg = types.ModuleType("playwright")
        patcher = mock.patch.dict(sys.modules, {"playwright": pkg, "playwright.sync_api": self.module})
        patcher.start(); case.addCleanup(patcher.stop)


class RenderHtmlTests(OfflineTestCase):
    def test_business_name_is_escaped(self):
        html = render_html(EVIL, 42, ["a"])
        self.assertNotIn("<script>alert", html)
        self.assertIn("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &lt;b&gt;Roofing&lt;/b&gt;", html)
        self.assertIn("42/100", html)

    def test_findings_escaped_and_limited_to_three(self):
        html = render_html("Acme", 1, ["<i>1</i>", "2", "3", "4"])
        self.assertIn("&lt;i&gt;1&lt;/i&gt;", html); self.assertEqual(3, html.count("<li>"))
        self.assertNotIn("<li>4</li>", html)

    def test_empty_findings(self):
        self.assertEqual(0, render_html("Acme", 0, []).count("<li>"))

    def test_score_is_not_escaped_but_is_typed_int_current_behavior(self):
        self.assertIn("<b>x</b>/100", render_html("Acme", "<b>x</b>", []))  # type hint only; callers pass ints


class RenderPdfTests(OfflineTestCase):
    def test_render_pdf_with_fake_playwright(self):
        fake = FakePlaywright(); fake.install(self)
        with tempfile.TemporaryDirectory() as d, mock.patch("shutil.which", return_value="/fake/chromium"):
            out = render_pdf(EVIL, 50, ["f"], Path(d) / "nested" / "r.pdf")
            self.assertTrue(out.is_file()); self.assertEqual(str(out), fake.pdf_path)
        self.assertNotIn("<script>alert", fake.html)
        self.assertEqual({"headless": True, "executable_path": "/fake/chromium"}, fake.launch_kwargs)
        self.assertTrue(fake.closed)

    def test_no_system_chromium_passes_none(self):
        fake = FakePlaywright(); fake.install(self)
        with tempfile.TemporaryDirectory() as d, mock.patch("shutil.which", return_value=None):
            render_pdf("Acme", 1, [], Path(d) / "r.pdf")
        self.assertIsNone(fake.launch_kwargs["executable_path"])

    def test_missing_playwright_raises_import_error(self):
        with mock.patch.dict(sys.modules, {"playwright": None, "playwright.sync_api": None}):
            with self.assertRaises(ImportError):
                render_pdf("Acme", 1, [], "/tmp/never-written.pdf")


class MissingCategoriesEndToEndTests(OfflineTestCase):
    def test_missing_pagespeed_categories_to_escaped_report(self):
        raw = b'{"lighthouseResult":{"categories":{"performance":{"score":null},"seo":{"score":0.9}},"audits":{}}}'
        ps = fetch_pagespeed("synthetic.test", "K", lambda _: (200, raw), sleep=lambda _: None)
        self.assertEqual("ok", ps.status)
        self.assertEqual("couldnt_check", ps.data["category_status"]["performance"]["status"])
        self.assertEqual("couldnt_check", ps.data["category_status"]["accessibility"]["status"])
        checks = {"pagespeed": {"status": ps.status, "data": ps.data}, "seo": {"status": "ok", "data": {"indexable": True}}}
        result = score({"q1": "150+"}, checks)
        html = render_html(EVIL, result["overall_score"], findings(result))
        self.assertNotIn("<script>alert", html)
        self.assertIn("&lt;script&gt;", html)
        self.assertNotIn("None/100", html)
