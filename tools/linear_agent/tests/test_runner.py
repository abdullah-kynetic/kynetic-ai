"""Offline tests for runner.py. No network, no Linear, no OpenCode, no key reads.

Run from the repo root:  python3 -m unittest discover -s tools/linear_agent/tests -v
"""
import os, re, sys, tempfile, unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import runner  # noqa: E402

STATES = {"Next": "s-next", "Doing": "s-doing", "Waiting": "s-wait", "Done": "s-done"}
LABELS = {"agent-ready": "l-ready", "waiting-on-abdullah": "l-wait", "ops": "l-ops"}


def issue(ident, state, labels, comments=()):
    return {"id": "id-" + ident, "identifier": ident, "title": "T " + ident, "description": "d",
            "url": "https://linear.example/" + ident, "state": state,
            "labels": {"nodes": [{"id": LABELS[n], "name": n} for n in labels]},
            "comments": {"nodes": list(comments)}}


class FakeLinear:
    """Stands in for runner.Composio. Records every call; answers from in-memory data."""

    def __init__(self, issues):
        self.issues, self.calls = issues, []

    def graphql(self, query, variables=None):
        self.calls.append((query, variables or {}))
        if query == runner.Q_META:
            return {"teams": {"nodes": [{"id": "t",
                    "states": {"nodes": [{"id": v, "name": k} for k, v in STATES.items()]},
                    "labels": {"nodes": [{"id": v, "name": k} for k, v in LABELS.items()]}}]}}
        if query == runner.Q_PENDING:
            # Apply the filters written in the real query text, so editing them breaks tests.
            state = re.search(r'state:\{name:\{eq:"([^"]+)"', query).group(1)
            label = re.search(r'labels:\{name:\{eq:"([^"]+)"', query).group(1)
            hit = [i for i in self.issues if i["state"] == state
                   and label in [l["name"] for l in i["labels"]["nodes"]]]
            return {"issues": {"nodes": hit}}
        return {}  # mutations

    def mutations(self):
        return [c for c in self.calls if c[0] in (runner.M_STATE, runner.M_LABELS, runner.M_COMMENT)]


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        p = mock.patch.object(runner, "LOG", os.path.join(self.tmp.name, "runs.jsonl"))
        p.start(); self.addCleanup(p.stop)
        # Fail loudly if anything reaches for a key, the network, or a subprocess.
        for name in ("composio_key", "opencode"):
            q = mock.patch.object(runner, name, side_effect=AssertionError(name + " must not run"))
            q.start(); self.addCleanup(q.stop)
        q = mock.patch.object(runner.urllib.request, "urlopen", side_effect=AssertionError("network"))
        q.start(); self.addCleanup(q.stop)
        q = mock.patch.dict(os.environ, {}, clear=False); q.start(); self.addCleanup(q.stop)
        os.environ.pop("NTFY_TOPIC", None)
        with open(os.path.join(runner.HERE, "EVALS.md")) as f:
            self.evals = f.read()


class TestPendingQuery(Base):
    def test_query_text_filters_next_agent_ready_and_team(self):
        q = runner.Q_PENDING
        self.assertIn('state:{name:{eq:"Next"}}', q)
        self.assertIn('labels:{name:{eq:"agent-ready"}}', q)
        self.assertIn("team:{key:{eq:$k}}", q)

    def test_only_next_and_agent_ready_cards_are_returned(self):
        fake = FakeLinear([
            issue("KOS-1", "Next", ["agent-ready"]),   # picked
            issue("KOS-2", "Next", ["ops"]),           # no agent-ready
            issue("KOS-3", "Doing", ["agent-ready"]),  # wrong state
            issue("KOS-4", "Waiting", ["agent-ready"]),
        ])
        with mock.patch("builtins.print"):
            runner.tick(fake, apply=False)
        picked = fake.graphql(runner.Q_PENDING, {"k": "KOS"})["issues"]["nodes"]
        self.assertEqual([i["identifier"] for i in picked], ["KOS-1"])
        pend = [c for c in fake.calls if c[0] == runner.Q_PENDING][0]
        self.assertEqual(pend[1], {"k": runner.TEAM_KEY})


class TestDryRun(Base):
    def test_dry_run_makes_zero_mutation_calls(self):
        fake = FakeLinear([issue("KOS-1", "Next", ["agent-ready", "ops"]),
                           issue("KOS-5", "Next", ["agent-ready"])])
        with mock.patch("builtins.print"):
            runner.tick(fake, apply=False)
        self.assertGreater(len(fake.calls), 0)          # reads happened
        self.assertEqual(fake.mutations(), [])          # zero writes
        for q, _ in fake.calls:
            self.assertNotIn("mutation", q)

    def test_dry_run_never_runs_a_model_or_notifies(self):
        fake = FakeLinear([issue("KOS-1", "Next", ["agent-ready"])])
        with mock.patch.object(runner, "notify") as n, mock.patch("builtins.print"):
            runner.tick(fake, apply=False)
        n.assert_not_called()  # opencode is patched to raise, so a model run would fail the test

    def test_apply_does_make_mutations(self):
        """Control: proves the zero-mutation assertion above can fail."""
        fake = FakeLinear([issue("KOS-1", "Next", ["agent-ready"])])
        iss = fake.issues[0]
        with mock.patch.object(runner, "work", return_value=("m", "ok result", True)), \
                mock.patch("builtins.print"):
            runner.process(fake, iss, STATES, LABELS, self.evals, apply=True)
        self.assertGreater(len(fake.mutations()), 0)


class TestEvalScoring(Base):
    def test_evals_file_states_fail_on_any_zero(self):
        self.assertRegex(self.evals, r"Fail if any item is 0")
        self.assertRegex(self.evals, r"under 7")

    def _work(self, verdicts):
        """Run work() with a scripted model: one result, then the given eval verdicts."""
        outs = iter(["RESULT_START\nanswer\nRESULT_END"] * 10)
        calls = {"n": 0}

        def fake_opencode(model, prompt):
            calls["n"] += 1
            return 0, next(outs), ""
        with mock.patch.object(runner, "opencode", side_effect=fake_opencode), \
                mock.patch.object(runner, "eval_check", side_effect=verdicts) as ec:
            res = runner.work(issue("KOS-1", "Next", ["agent-ready"]), self.evals)
        return res, ec, calls

    def test_pass_verdict_is_accepted_first_try(self):
        (model, result, ok), ec, _ = self._work([{"pass": True}])
        self.assertTrue(ok); self.assertEqual(result, "answer"); self.assertEqual(ec.call_count, 1)

    def test_failing_verdict_retries_then_reports_not_passed(self):
        fail = {"pass": False, "fixes": "item 3 scored 0"}
        (model, result, ok), ec, calls = self._work([fail] * 3)
        self.assertFalse(ok)                                   # never marked as passing
        self.assertEqual(ec.call_count, runner.MAX_EVAL_RETRIES + 1)
        self.assertEqual(calls["n"], 1 + runner.MAX_EVAL_RETRIES)  # first run + retries

    def test_fail_then_pass_is_accepted(self):
        (_, _, ok), ec, _ = self._work([{"pass": False, "fixes": "x"}, {"pass": True}])
        self.assertTrue(ok); self.assertEqual(ec.call_count, 2)

    def test_failed_eval_is_flagged_in_the_posted_comment(self):
        fake = FakeLinear([issue("KOS-1", "Next", ["agent-ready"])])
        with mock.patch.object(runner, "work", return_value=("m", "res", False)), mock.patch("builtins.print"):
            runner.process(fake, fake.issues[0], STATES, LABELS, self.evals, apply=True)
        bodies = [v["b"] for q, v in fake.calls if q == runner.M_COMMENT]
        self.assertIn("did not pass every eval check", bodies[-1])

    @unittest.expectedFailure
    def test_score_zero_in_model_reply_fails_the_eval(self):
        """GAP: eval_check trusts the model's own {"pass": ...}. A reply that scores an item 0
        but says pass=true is accepted. runner.py has no numeric scoring to enforce 'fail on any 0'."""
        with mock.patch.object(runner, "opencode", return_value=(0, '{"pass": true, "scores": [2,2,0,2,2,2,2]}', "")):
            v = runner.eval_check("m", "work", self.evals)
        self.assertFalse(v["pass"])


class TestLabels(Base):
    def _run(self, labels):
        fake = FakeLinear([issue("KOS-1", "Next", labels)])
        with mock.patch.object(runner, "work", return_value=("m", "res", True)), mock.patch("builtins.print"):
            runner.process(fake, fake.issues[0], STATES, LABELS, self.evals, apply=True)
        return fake

    def label_updates(self, fake):
        return [v["l"] for q, v in fake.calls if q == runner.M_LABELS]

    def test_existing_labels_kept_and_waiting_label_added(self):
        fake = self._run(["agent-ready", "ops"])
        first, last = self.label_updates(fake)
        self.assertEqual(first, ["l-ready", "l-ops"])                       # on pickup: nothing dropped
        self.assertEqual(last, ["l-ready", "l-ops", "l-wait"])              # on finish: kept + waiting

    def test_stale_waiting_label_is_removed_on_rerun_not_duplicated(self):
        fake = self._run(["agent-ready", "waiting-on-abdullah", "ops"])
        first, last = self.label_updates(fake)
        self.assertNotIn("l-wait", first)
        self.assertEqual(last.count("l-wait"), 1)
        self.assertEqual(set(last), {"l-ready", "l-ops", "l-wait"})

    def test_card_moves_doing_then_waiting_in_order(self):
        fake = self._run(["agent-ready"])
        self.assertEqual([v["s"] for q, v in fake.calls if q == runner.M_STATE], ["s-doing", "s-wait"])

    def test_no_model_result_still_moves_to_waiting_with_needs_you(self):
        fake = FakeLinear([issue("KOS-1", "Next", ["agent-ready"])])
        with mock.patch.object(runner, "work", return_value=(None, None, False)), mock.patch("builtins.print"):
            runner.process(fake, fake.issues[0], STATES, LABELS, self.evals, apply=True)
        bodies = [v["b"] for q, v in fake.calls if q == runner.M_COMMENT]
        self.assertIn("Could not finish", bodies[-1])
        self.assertEqual([v["s"] for q, v in fake.calls if q == runner.M_STATE][-1], "s-wait")


class TestHelpers(Base):
    def test_extract_result_block(self):
        self.assertEqual(runner.extract("x RESULT_START\n hi \nRESULT_END y"), "hi")
        self.assertIsNone(runner.extract("no markers"))

    def test_prompt_separates_human_comments_from_own_earlier_results(self):
        c = [{"body": runner.MARK + "\nold result", "user": None}, {"body": "please redo", "user": {"name": "A"}}]
        p = runner.build_prompt(issue("KOS-1", "Next", ["agent-ready"], c), "EV")
        self.assertIn("A: please redo", p); self.assertIn("old result", p)
        self.assertNotIn(runner.MARK, p)


if __name__ == "__main__":
    unittest.main()
