import subprocess, sys, tempfile, unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE))
import check  # noqa: E402

DENY = ["Fictional Acme Roofing"]


class CheckTests(unittest.TestCase):
    def kinds(self, text, deny=DENY):
        return [f[2] for f in check.scan_text(text, "f.ts", deny)]

    def test_denylist_name_flagged_with_line(self):
        f = check.scan_text("ok\nname: 'Fictional Acme Roofing'\n", "f.ts", DENY)
        self.assertEqual([(x[1], x[2]) for x in f], [(2, "denylist-name")])

    def test_denylist_case_insensitive_word_boundary(self):
        self.assertEqual(self.kinds("fictional acme roofing"), ["denylist-name"])
        self.assertEqual(self.kinds("Fictional Acme Roofings"), [])

    def test_bad_email_flagged(self):
        self.assertEqual(self.kinds("a@gmail.com"), ["email"])

    def test_safe_emails_not_flagged(self):
        self.assertEqual(self.kinds("owner@example.com b@x.example.org c@example.net"), [])

    def test_phone_fictional_not_flagged(self):
        self.assertEqual(self.kinds("202-555-0100 (415) 555-0199 +1 202.555.0142"), [])

    def test_phone_real_flagged(self):
        self.assertEqual(self.kinds("call 202-555-0200"), ["phone"])
        self.assertEqual(self.kinds("call (206) 123-4567"), ["phone"])

    def test_external_url_flagged_safe_not(self):
        self.assertEqual(self.kinds("https://acmeroofing.com/x"), ["external-url"])
        self.assertEqual(self.kinds("http://localhost:3000 https://example.com"), [])

    def test_cli_exit_codes(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "deny.txt").write_text("# c\nFictional Acme Roofing\n")
            (d / "bad.txt").write_text("Fictional Acme Roofing\n")
            (d / "clean.txt").write_text("owner@example.com 202-555-0100\n")
            run = lambda *a: subprocess.run([sys.executable, str(HERE / "check.py"), *a], capture_output=True, text=True)
            bad = run("--denylist", str(d / "deny.txt"), str(d / "bad.txt"))
            self.assertEqual(bad.returncode, 1)
            self.assertIn("bad.txt:1:", bad.stdout)
            self.assertEqual(run("--denylist", str(d / "deny.txt"), str(d / "clean.txt")).returncode, 0)


if __name__ == "__main__":
    unittest.main()
