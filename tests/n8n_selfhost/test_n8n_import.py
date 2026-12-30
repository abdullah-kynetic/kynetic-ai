"""Offline tests for tools/n8n_import.py: synthetic workflows, fake n8n HTTP, mocked load_env."""
import importlib.util
import io
import json
import sys
import urllib.error
import urllib.request

import pytest

from conftest import REPO, NetworkBlocked

FAKE_ENV = {"N8N_SELF_BASE_URL": "https://n8n.example.invalid/", "N8N_SELF_API_KEY": "fake-key-not-a-secret"}


def load_module():
    spec = importlib.util.spec_from_file_location("n8n_import_under_test", REPO / "tools" / "n8n_import.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class FakeN8n:
    """Stands in for urllib.request.urlopen. Records every request; never touches a socket."""

    def __init__(self, existing=(), post_active=False, fail_on=None):
        self.existing = list(existing)
        self.post_active = post_active
        self.fail_on = fail_on
        self.requests = []
        self.next_id = 100

    def __call__(self, req, timeout=None):
        path = req.full_url
        body = json.loads(req.data) if req.data else None
        self.requests.append({"method": req.get_method(), "url": path, "body": body,
                              "headers": {k.lower(): v for k, v in req.header_items()}, "timeout": timeout})
        if self.fail_on and self.fail_on(req):
            raise urllib.error.HTTPError(path, 500, "boom", {}, io.BytesIO(b"{}"))
        if req.get_method() == "GET":
            return Resp({"data": [{"name": n} for n in self.existing]})
        if req.get_method() == "POST" and path.endswith("/api/v1/workflows"):
            self.next_id += 1
            return Resp({"id": str(self.next_id), "active": self.post_active, "name": body["name"]})
        raise AssertionError(f"unexpected request {req.get_method()} {path}")

    def methods(self):
        return [r["method"] for r in self.requests]

    def posts(self):
        return [r for r in self.requests if r["method"] == "POST"]


class Resp(io.BytesIO):
    def __init__(self, obj):
        super().__init__(json.dumps(obj).encode())

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def wf(name, **extra):
    d = {"name": name, "nodes": [{"name": "Start", "type": "n8n-nodes-base.manualTrigger"}],
         "connections": {}, "active": True, "id": "OLD-ID", "pinData": {"x": 1},
         "settings": {"executionOrder": "v1", "timezone": "America/Chicago", "secretSetting": "drop-me"}}
    d.update(extra)
    return d


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    """Module whose ROOT is a temp dir holding two synthetic workflows; load_env is mocked."""
    mod = load_module()
    root = tmp_path / "repo"
    d = root / "n8n" / "workflows" / "active"
    d.mkdir(parents=True)
    (d / "a-new__1.json").write_text(json.dumps(wf("Synthetic New")))
    (d / "b-existing__2.json").write_text(json.dumps(wf("Synthetic Existing")))
    monkeypatch.setattr(mod, "ROOT", root)
    monkeypatch.setattr(mod, "load_env", lambda: dict(FAKE_ENV))
    return mod, root


def run_main(mod, monkeypatch, fake, *args):
    monkeypatch.setattr(urllib.request, "urlopen", fake)
    monkeypatch.setattr(sys, "argv", ["n8n_import.py", *args])
    mod.main()


def test_dry_run_creates_nothing_and_skips_existing(sandbox, monkeypatch, capsys):
    mod, _ = sandbox
    fake = FakeN8n(existing=["Synthetic Existing"])
    run_main(mod, monkeypatch, fake)
    out = capsys.readouterr().out
    assert fake.methods() == ["GET"]  # only the list call; no POST/PUT/PATCH/DELETE
    assert "would create inactive: Synthetic New" in out
    assert "skip (exists): Synthetic Existing" in out
    assert "dry run; add --apply to create" in out


def test_apply_creates_only_the_missing_one_and_it_is_inactive(sandbox, monkeypatch, capsys):
    mod, _ = sandbox
    fake = FakeN8n(existing=["Synthetic Existing"], post_active=False)
    run_main(mod, monkeypatch, fake, "--apply")
    out = capsys.readouterr().out
    assert len(fake.posts()) == 1
    assert fake.posts()[0]["body"]["name"] == "Synthetic New"
    assert "created inactive: Synthetic New -> 101 (active=False)" in out
    assert "skip (exists): Synthetic Existing" in out
    assert "dry run" not in out


def test_apply_never_sends_active_flag_and_never_calls_activate(sandbox, monkeypatch):
    mod, _ = sandbox
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--apply")
    assert len(fake.posts()) == 2
    for r in fake.requests:
        assert "/activate" not in r["url"] and "/deactivate" not in r["url"]
        assert r["method"] in ("GET", "POST")
    for r in fake.posts():
        assert "active" not in r["body"]
        assert set(r["body"]) == {"name", "nodes", "connections", "settings"}  # no id, pinData


def test_settings_are_filtered_to_allowlist(sandbox, monkeypatch):
    mod, _ = sandbox
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--apply")
    for r in fake.posts():
        assert r["body"]["settings"] == {"executionOrder": "v1", "timezone": "America/Chicago"}


def test_workflow_without_settings_gets_empty_settings(sandbox, monkeypatch):
    mod, root = sandbox
    w = wf("No Settings")
    del w["settings"]
    (root / "n8n/workflows/active/c.json").write_text(json.dumps(w))
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--apply")
    body = [r["body"] for r in fake.posts() if r["body"]["name"] == "No Settings"][0]
    assert body["settings"] == {}


def test_requests_use_fake_base_url_key_header_and_timeout(sandbox, monkeypatch):
    mod, _ = sandbox
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--apply")
    assert fake.requests[0]["url"] == "https://n8n.example.invalid/api/v1/workflows?limit=250"
    for r in fake.requests:
        assert r["headers"]["x-n8n-api-key"] == "fake-key-not-a-secret"
        assert r["headers"]["content-type"] == "application/json"
        assert r["timeout"] == 60


def test_bucket_flag_selects_folder(sandbox, monkeypatch, capsys):
    mod, root = sandbox
    other = root / "n8n/workflows/archive"
    other.mkdir()
    (other / "z.json").write_text(json.dumps(wf("Archived One")))
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--bucket", "archive")
    out = capsys.readouterr().out
    assert "would create inactive: Archived One" in out
    assert "Synthetic New" not in out


def test_files_processed_in_sorted_order(sandbox, monkeypatch, capsys):
    mod, _ = sandbox
    run_main(mod, monkeypatch, FakeN8n())
    lines = [l for l in capsys.readouterr().out.splitlines() if l.startswith("would create")]
    # a-new__1.json sorts before b-existing__2.json
    assert lines == ["would create inactive: Synthetic New", "would create inactive: Synthetic Existing"]


def test_empty_bucket_is_a_quiet_dry_run(sandbox, monkeypatch, capsys):
    mod, root = sandbox
    (root / "n8n/workflows/empty").mkdir()
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--bucket", "empty", "--apply")
    assert fake.posts() == []
    assert "dry run" not in capsys.readouterr().out


def test_http_error_on_create_propagates_and_stops(sandbox, monkeypatch):
    mod, _ = sandbox
    fake = FakeN8n(fail_on=lambda r: r.get_method() == "POST")
    with pytest.raises(urllib.error.HTTPError):
        run_main(mod, monkeypatch, fake, "--apply")
    assert len(fake.posts()) == 1  # stopped at the first failure


def test_unmocked_network_fails_the_test(sandbox, monkeypatch):
    """Without a fake installed, the autouse guard makes any call fail loudly."""
    mod, _ = sandbox
    monkeypatch.setattr(sys, "argv", ["n8n_import.py", "--apply"])
    with pytest.raises(NetworkBlocked):
        mod.main()


def test_call_builds_request_from_env(monkeypatch):
    mod = load_module()
    fake = FakeN8n()
    monkeypatch.setattr(urllib.request, "urlopen", fake)
    mod.call(FAKE_ENV, "POST", "/workflows", {"name": "x"})
    r = fake.requests[0]
    assert r["url"] == "https://n8n.example.invalid/api/v1/workflows"  # trailing slash stripped
    assert r["body"] == {"name": "x"}


def test_load_env_reads_only_the_patched_root_and_os_environ_wins(tmp_path, monkeypatch):
    mod = load_module()
    root = tmp_path / "fake-root"
    root.mkdir()
    # The conftest guard refuses any file literally named .env, so exercise load_env through a
    # patched ROOT with no .env: it must fall back to os.environ only.
    monkeypatch.setattr(mod, "ROOT", root)
    monkeypatch.setenv("N8N_SELF_BASE_URL", "https://from-environ.invalid")
    env = mod.load_env()
    assert env["N8N_SELF_BASE_URL"] == "https://from-environ.invalid"


def test_load_env_against_real_root_is_refused_by_guard():
    """If a test ever lets load_env hit the real repo .env, the guard (only when it exists) fails it.
    Where the repo has no .env this is a no-op, which is also safe."""
    mod = load_module()
    if (REPO / ".env").exists():
        with pytest.raises(AssertionError, match=r"\.env"):
            mod.load_env()


def test_real_active_bucket_dry_run_with_fake_server(monkeypatch, capsys):
    """Dry run over the real backed-up workflow JSON files: all parse, nothing is created."""
    mod = load_module()
    monkeypatch.setattr(mod, "load_env", lambda: dict(FAKE_ENV))
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake)
    out = capsys.readouterr().out
    n = len(list((REPO / "n8n/workflows/active").glob("*.json")))
    assert out.count("would create inactive:") == n and n > 0
    assert fake.methods() == ["GET"]


# --- Defects: expected behaviour that the current code does not have (xfail strict = flips if fixed) ---

@pytest.mark.xfail(strict=True, reason="DEFECT D1: duplicate names inside one batch are both created ('have' is not updated after a POST)")
def test_defect_duplicate_names_in_same_run_create_once(sandbox, monkeypatch):
    mod, root = sandbox
    (root / "n8n/workflows/active/c-dupe.json").write_text(json.dumps(wf("Synthetic New")))
    fake = FakeN8n()
    run_main(mod, monkeypatch, fake, "--apply")
    names = [r["body"]["name"] for r in fake.posts()]
    assert names.count("Synthetic New") == 1


@pytest.mark.xfail(strict=True, reason="DEFECT D2: if n8n answers active=true the script only prints it; it neither fails nor deactivates")
def test_defect_active_true_response_is_treated_as_error(sandbox, monkeypatch):
    mod, _ = sandbox
    fake = FakeN8n(post_active=True)
    with pytest.raises(Exception):
        run_main(mod, monkeypatch, fake, "--apply")


@pytest.mark.xfail(strict=True, reason="DEFECT D3: only the first 250 workflows are listed; no pagination (cursor), so name checks can miss existing ones")
def test_defect_list_call_follows_pagination(sandbox, monkeypatch):
    mod, _ = sandbox
    calls = []

    def fake(req, timeout=None):
        calls.append(req.full_url)
        if req.get_method() == "GET" and "cursor=" not in req.full_url:
            return Resp({"data": [{"name": "Synthetic Existing"}], "nextCursor": "abc"})
        if req.get_method() == "GET":
            return Resp({"data": [{"name": "Synthetic New"}], "nextCursor": None})
        raise AssertionError("should have skipped both")

    run_main(mod, monkeypatch, fake, "--apply")


def test_defect_missing_env_key_is_raw_keyerror(sandbox, monkeypatch):
    """DEFECT D4 (documented, not xfail): missing N8N_SELF_* gives a bare KeyError traceback, no hint."""
    mod, _ = sandbox
    monkeypatch.setattr(mod, "load_env", lambda: {})
    monkeypatch.setattr(sys, "argv", ["n8n_import.py"])
    with pytest.raises(KeyError, match="N8N_SELF_BASE_URL"):
        mod.main()


def test_defect_bucket_flag_without_value_is_indexerror(sandbox, monkeypatch):
    """DEFECT D5 (documented): '--bucket' as last arg raises IndexError instead of a usage message."""
    mod, _ = sandbox
    monkeypatch.setattr(sys, "argv", ["n8n_import.py", "--bucket"])
    with pytest.raises(IndexError):
        mod.main()
