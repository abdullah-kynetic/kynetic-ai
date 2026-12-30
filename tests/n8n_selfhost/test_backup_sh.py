"""Offline tests for n8n/deploy/backup.sh.

The script hard-codes /var/backups/n8n and /opt/n8n. The tests run a COPY of the script with those two
paths rewritten into a temp dir (the original file is never edited), with fake docker/age/rclone first
on PATH. Nothing real is called; the .env used is a synthetic file named 'envfile' in the temp dir.
"""
import os
import shutil
import stat
import subprocess
import tarfile
import time

import pytest

from conftest import REPO

SCRIPT = REPO / "n8n" / "deploy" / "backup.sh"

FAKE_DOCKER = """#!/bin/bash
echo "docker $*" >> "$FAKE_LOG"
[ -n "${FAKE_DOCKER_FAIL:-}" ] && { echo "docker: fake failure" >&2; exit 1; }
printf 'FAKE-PGDUMP'
"""
FAKE_AGE = """#!/bin/bash
echo "age $*" >> "$FAKE_LOG"
out=""; recip=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2;; -R) recip="$2"; shift 2;; *) shift;; esac; done
[ -f "$recip" ] || { echo "age: recipients file missing" >&2; exit 1; }
if [ -n "${FAKE_AGE_FAIL:-}" ]; then head -c 10 > "$out"; echo "age: fake failure" >&2; exit 1; fi
cat > "$out"   # "encryption" is identity so tests can open the archive
"""
FAKE_RCLONE = """#!/bin/bash
echo "rclone $*" >> "$FAKE_LOG"
case "$1" in
  listremotes) [ -n "${FAKE_REMOTE:-}" ] && echo "n8n-offsite:"; echo "other:";;
  copy) [ -n "${FAKE_RCLONE_COPY_FAIL:-}" ] && exit 1; exit 0;;
esac
"""


@pytest.fixture
def env(tmp_path):
    root = tmp_path / "opt-n8n"
    (root / "n8n-data").mkdir(parents=True)
    (root / "n8n-data" / "config").write_text("synthetic-config")
    # .env is created through the OS, not the guarded Path API, to keep the 'never read .env' guard strict.
    fd = os.open(root / ".env", os.O_CREAT | os.O_WRONLY, 0o600)
    os.write(fd, b"N8N_ENCRYPTION_KEY=synthetic-not-real\nN8N_DB_PASSWORD=synthetic\n")
    os.close(fd)
    (root / "backup-recipient.txt").write_text("age1syntheticrecipient\n")
    backups = tmp_path / "backups"
    tmp = tmp_path / "tmp"
    tmp.mkdir()
    bindir = tmp_path / "bin"
    bindir.mkdir()
    for name, body in (("docker", FAKE_DOCKER), ("age", FAKE_AGE), ("rclone", FAKE_RCLONE)):
        f = bindir / name
        f.write_text(body)
        f.chmod(0o755)
    script = tmp_path / "backup-under-test.sh"
    text = SCRIPT.read_text().replace("/var/backups/n8n", str(backups)).replace("/opt/n8n", str(root))
    assert "/opt/n8n" not in text and "/var/backups" not in text
    script.write_text(text)
    log = tmp_path / "calls.log"
    log.write_text("")
    e = {"PATH": f"{bindir}:/usr/bin:/bin", "FAKE_LOG": str(log), "TMPDIR": str(tmp), "HOME": str(tmp_path)}
    return type("E", (), dict(root=root, backups=backups, tmp=tmp, script=script, log=log, env=e, bindir=bindir))


def run(env, **extra):
    e = dict(env.env)
    e.update(extra)
    return subprocess.run(["bash", str(env.script)], env=e, capture_output=True, text=True, timeout=60)


def archives(env):
    return sorted(env.backups.glob("n8n-*.tar.age")) if env.backups.exists() else []


def calls(env):
    return env.log.read_text().splitlines()


def test_script_syntax_and_safety_header():
    r = subprocess.run(["bash", "-n", str(SCRIPT)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    text = SCRIPT.read_text()
    assert "set -euo pipefail" in text and "umask 077" in text and "trap 'rm -rf \"$T\"' EXIT" in text


def test_fakes_shadow_real_commands(env):
    r = subprocess.run(["bash", "-c", "command -v docker age rclone"], env=env.env, capture_output=True, text=True)
    assert r.stdout.split() == [str(env.bindir / c) for c in ("docker", "age", "rclone")]


def test_happy_path_without_offsite_warns_and_writes_archive(env):
    r = run(env)
    assert r.returncode == 0, r.stderr
    assert "WARNING: no n8n-offsite rclone remote" in r.stdout
    assert "backup ok: n8n-" in r.stdout
    (a,) = archives(env)
    assert stat.S_IMODE(a.stat().st_mode) == 0o600  # umask 077
    assert not any(c.startswith("rclone copy") for c in calls(env))


def test_archive_contains_dump_env_and_data_and_docker_args(env):
    run(env)
    (a,) = archives(env)
    with tarfile.open(a) as t:
        assert sorted(t.getnames()) == ["env", "n8n-data.tar.gz", "n8n.dump"]
        assert t.extractfile("n8n.dump").read() == b"FAKE-PGDUMP"
        assert b"N8N_ENCRYPTION_KEY=synthetic-not-real" in t.extractfile("env").read()
    assert "docker exec n8n-n8n-db-1 pg_dump -U n8n -Fc n8n" in calls(env)
    assert any(c.startswith("age -R ") and str(env.root / "backup-recipient.txt") in c and " -o " in c for c in calls(env))


def test_env_contents_never_printed(env):
    r = run(env)
    assert "synthetic-not-real" not in r.stdout + r.stderr


def test_with_offsite_remote_copies_archive(env):
    r = run(env, FAKE_REMOTE="1")
    assert r.returncode == 0, r.stderr
    assert "offsite copy ok" in r.stdout and "WARNING" not in r.stdout
    (a,) = archives(env)
    assert f"rclone copy {a} n8n-offsite:n8n-backups/ --quiet" in calls(env)


def test_offsite_copy_failure_exits_nonzero_but_keeps_local_archive(env):
    r = run(env, FAKE_REMOTE="1", FAKE_RCLONE_COPY_FAIL="1")
    assert r.returncode != 0
    assert len(archives(env)) == 1
    assert "backup ok" not in r.stdout


def test_retention_deletes_only_old_matching_archives(env):
    env.backups.mkdir()
    old = env.backups / "n8n-20200101-0000.tar.age"
    recent = env.backups / "n8n-20991231-0000.tar.age"
    other_old = env.backups / "notes-old.txt"
    for f in (old, recent, other_old):
        f.write_text("x")
    t = time.time() - 20 * 86400
    os.utime(old, (t, t))
    os.utime(other_old, (t, t))
    r = run(env)
    assert r.returncode == 0, r.stderr
    assert not old.exists()
    assert recent.exists() and other_old.exists()
    assert len(archives(env)) == 2


def test_docker_failure_aborts_before_encrypting_and_cleans_temp(env):
    r = run(env, FAKE_DOCKER_FAIL="1")
    assert r.returncode != 0
    assert archives(env) == []
    assert not any(c.startswith("age ") for c in calls(env))
    assert list(env.tmp.iterdir()) == []  # trap removed the temp dir
    assert "backup ok" not in r.stdout


def test_age_failure_exits_nonzero_and_cleans_temp(env):
    r = run(env, FAKE_AGE_FAIL="1")
    assert r.returncode != 0
    assert "backup ok" not in r.stdout
    assert list(env.tmp.iterdir()) == []


@pytest.mark.xfail(strict=True, reason="DEFECT B1: a failed age run can leave a partial n8n-*.tar.age (fake age writes output before failing, as a real tool may); script does not write to a temp name and rename")
def test_age_failure_leaves_no_partial_archive_in_backup_dir(env):
    """Expected: a failed run should not leave a truncated n8n-*.tar.age that retention treats as a good backup."""
    run(env, FAKE_AGE_FAIL="1")
    assert archives(env) == [], "partial archive left behind (see DEFECT B1 in the review doc)"


def test_missing_recipient_file_fails_without_archive(env):
    (env.root / "backup-recipient.txt").unlink()
    r = run(env)
    assert r.returncode != 0
    assert "backup ok" not in r.stdout


def test_missing_env_file_fails_before_encrypting(env):
    os.unlink(env.root / ".env")
    r = run(env)
    assert r.returncode != 0
    assert not any(c.startswith("age ") for c in calls(env))
