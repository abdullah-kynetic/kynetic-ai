"""Unit tests: synthetic git repo in a temp dir, no network, no real data.
Run: python3 -m unittest discover -s tools/migration-check -v
"""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import migration_check as mc  # noqa: E402

ENV = {**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
       "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}


class Repo:
    def __init__(self, path):
        self.path = path
        self.g("init", "-q", "-b", "main")
        self.entries = []

    def g(self, *a):
        return subprocess.run(["git", "-C", self.path, *a], check=True, capture_output=True,
                              text=True, env=ENV).stdout

    def write(self, rel, text):
        full = os.path.join(self.path, rel)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "w") as f:
            f.write(text)

    def add_migration(self, name, when=None, journal=True, sql=True, idx=None):
        if sql:
            self.write("crm/drizzle/%s.sql" % name, "-- %s\n" % name)
        if journal:
            n = len(self.entries)
            self.entries.append({"idx": n if idx is None else idx, "version": "7",
                                 "when": when or 1000 + n, "tag": name, "breakpoints": True})
        self.flush()

    def flush(self, raw=None):
        self.write("crm/drizzle/meta/_journal.json",
                   raw if raw is not None else json.dumps({"version": "7", "dialect": "postgresql", "entries": self.entries}))

    def commit(self, msg="c"):
        self.g("add", "-A")
        self.g("commit", "-q", "-m", msg)

    def branch(self, name, start="main"):
        self.g("checkout", "-q", "-b", name, start)
        self.entries = json.loads(self.g("show", "%s:crm/drizzle/meta/_journal.json" % start))["entries"]

    def checkout_main(self):
        self.g("checkout", "-q", "main")


def run(repo, refs, base="main"):
    buf = io.StringIO()
    code = mc.run(repo.path, base, refs, out=buf)
    return code, buf.getvalue()


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.r = Repo(self.tmp.name)
        self.r.add_migration("0000_init")
        self.r.add_migration("1620_latest")
        self.r.commit("base")

    def tearDown(self):
        self.tmp.cleanup()

    def mk(self, name, *names, **kw):
        self.r.checkout_main()
        self.r.branch(name)
        for n in names:
            self.r.add_migration(n, when=5000 + len(self.r.entries), **kw)
        self.r.commit(name)
        self.r.checkout_main()

    def test_base_alone_ok(self):
        code, out = run(self.r, [])
        self.assertEqual(code, 0, out)

    def test_single_clean_branch_ok(self):
        self.mk("a", "1630_a")
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 0, out)

    def test_two_branches_same_prefix_collide(self):
        self.mk("a", "1630_demo")
        self.mk("b", "1630_rules")
        code, out = run(self.r, ["a", "b"])
        self.assertEqual(code, 1)
        self.assertIn("COLLISION 1630", out)
        self.assertIn("1630_demo.sql", out)
        self.assertIn("1630_rules.sql", out)

    def test_same_when_across_branches_warns(self):
        self.mk("a", "1630_a")
        self.mk("b", "1650_b")
        self.r.checkout_main()
        # mk() gives both the same 'when' (5000 + len(entries))
        code, out = run(self.r, ["a", "b"])
        self.assertEqual(code, 0, out)
        self.assertIn("share journal 'when'", out)

    def test_different_prefixes_ok(self):
        self.mk("a", "1630_a")
        self.mk("b", "1650_b")
        code, out = run(self.r, ["a", "b"])
        self.assertEqual(code, 0, out)

    def test_stacked_branches_share_file_not_collision(self):
        self.mk("a", "1630_demo")
        self.r.branch("c", "a")
        self.r.add_migration("1640_scan", when=9000)
        self.r.commit("c")
        self.r.checkout_main()
        code, out = run(self.r, ["a", "c"])
        self.assertEqual(code, 0, out)
        self.assertIn("shared", out)

    def test_same_name_different_content_collides(self):
        self.mk("a", "1630_x")
        self.r.branch("b")
        self.r.write("crm/drizzle/1630_x.sql", "-- different\n")
        self.r.entries.append({"idx": 2, "version": "7", "when": 7000, "tag": "1630_x", "breakpoints": True})
        self.r.flush()
        self.r.commit("b")
        self.r.checkout_main()
        code, out = run(self.r, ["a", "b"])
        self.assertEqual(code, 1)
        self.assertIn("COLLISION 1630", out)

    def test_collision_with_base_prefix(self):
        self.mk("a", "1620_other")
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("collides with 1620_latest.sql", out)

    def test_branch_adds_duplicate_prefix(self):
        self.mk("a", "1630_x", "1630_y")
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("duplicate prefix 1630", out)

    def test_sql_without_journal_entry(self):
        self.mk("a", "1630_x", journal=False)
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("has no journal entry", out)

    def test_journal_entry_without_sql(self):
        self.mk("a", "1630_x", sql=False)
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("1630_x has no added SQL file", out)

    def test_duplicate_journal_tag(self):
        self.r.branch("a")
        self.r.add_migration("1630_x", when=5000)
        self.r.entries.append(dict(self.r.entries[-1], idx=99))
        self.r.flush()
        self.r.commit("a")
        self.r.checkout_main()
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("more than once", out)

    def test_broken_journal_json(self):
        self.r.branch("a")
        self.r.write("crm/drizzle/1630_x.sql", "-- x\n")
        self.r.flush(raw="{not json")
        self.r.commit("a")
        self.r.checkout_main()
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("journal is not valid", out)

    def test_existing_migration_modified_is_error(self):
        self.r.branch("a")
        self.r.write("crm/drizzle/0000_init.sql", "-- edited\n")
        self.r.commit("a")
        self.r.checkout_main()
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("0000_init.sql was modified", out)

    def test_removed_base_entry_is_error(self):
        self.r.branch("a")
        self.r.entries = self.r.entries[:-1]
        self.r.flush()
        self.r.commit("a")
        self.r.checkout_main()
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 1)
        self.assertIn("1620_latest from base was removed", out)

    def test_stale_when_is_warning_only(self):
        self.r.branch("a")
        self.r.add_migration("1630_x", when=1)
        self.r.commit("a")
        self.r.checkout_main()
        code, out = run(self.r, ["a"])
        self.assertEqual(code, 0, out)
        self.assertIn("warning", out)

    def test_base_journal_mismatch_reported(self):
        self.r.add_migration("1630_orphan", journal=False)
        self.r.commit("orphan")
        code, out = run(self.r, [])
        self.assertEqual(code, 1)
        self.assertIn("has no journal entry", out)

    def test_origin_prefix_fallback_and_unknown_ref(self):
        self.mk("a", "1630_a")
        self.r.g("update-ref", "refs/remotes/origin/a", "a")
        self.r.g("branch", "-q", "-D", "a")
        code, _ = run(self.r, ["a"])
        self.assertEqual(code, 0)
        with self.assertRaises(mc.GitError):
            run(self.r, ["nope"])
        self.assertEqual(mc.main(["--repo", self.r.path, "--base", "main", "nope"]), 2)

    def test_refs_not_moved(self):
        self.mk("a", "1630_x")
        self.mk("b", "1630_y")
        before = self.r.g("for-each-ref") + self.r.g("status", "--porcelain")
        run(self.r, ["a", "b"])
        self.assertEqual(before, self.r.g("for-each-ref") + self.r.g("status", "--porcelain"))


if __name__ == "__main__":
    unittest.main()
