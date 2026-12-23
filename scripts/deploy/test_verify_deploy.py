"""Tests for scripts/verify-deploy.sh (P0-14, checklist S1-01). Offline: fake server on localhost."""
import os
import subprocess
import tempfile
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(HERE, "..", "verify-deploy.sh")
FAKE = os.path.join(HERE, "fake_portal.py")
SHA = "0123456789abcdef0123456789abcdef01234567"


def run(modes="", **over):
    with tempfile.TemporaryDirectory() as d:
        pf = os.path.join(d, "port")
        srv = subprocess.Popen(["python3", "-I", FAKE, pf, SHA, modes])
        try:
            for _ in range(50):
                if os.path.exists(pf) and os.path.getsize(pf):
                    break
                time.sleep(0.1)
            env = dict(os.environ,
                       BASE_URL="http://127.0.0.1:" + open(pf).read(),
                       STATUS_CMD="echo commit=" + SHA,
                       DUMP_CMD="echo 100 /x.dump",
                       APPLIED_CMD="echo 143",
                       RUNTIME_ENV_CMD="printf 'PROVIDER_MODE=stub\\nOUTBOUND_ENABLED=false\\n'",
                       FAILED_JOBS_CMD="echo 0")
            env.update(over)
            return subprocess.run(["bash", SCRIPT, SHA], env=env, capture_output=True, text=True)
        finally:
            srv.kill()
            srv.wait()


def failed(r, n):
    return any(l.startswith("FAIL  %d " % n) for l in r.stdout.splitlines())


class VerifyDeploy(unittest.TestCase):
    def test_S1_01_A1_all_nine_pass(self):
        r = run()
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertEqual(r.stdout.count("PASS"), 9)

    def test_S1_01_A2_health_fail(self):
        r = run("health_500")
        self.assertEqual(r.returncode, 1)
        self.assertTrue(failed(r, 1))

    def test_S1_01_A3_database_fail(self):
        r = run("db_fail")
        self.assertTrue(failed(r, 2))

    def test_S1_01_A4_worker_stale(self):
        r = run("worker_stale")
        self.assertTrue(failed(r, 3))

    def test_S1_01_A5_wrong_sha(self):
        r = run(STATUS_CMD="echo commit=ffffffffffffffffffffffffffffffffffffffff")
        self.assertTrue(failed(r, 4))

    def test_S1_01_A6_empty_or_missing_dump(self):
        self.assertTrue(failed(run(DUMP_CMD="echo 0 /x.dump"), 5))
        self.assertTrue(failed(run(DUMP_CMD="echo none"), 5))

    def test_S1_01_A7_migration_mismatch(self):
        self.assertTrue(failed(run(APPLIED_CMD="echo 142"), 6))

    def test_S1_01_A8_flags(self):
        r = run(RUNTIME_ENV_CMD="printf 'PROVIDER_MODE=live\\nOUTBOUND_ENABLED=false\\n'")
        self.assertTrue(failed(r, 7))
        r = run(RUNTIME_ENV_CMD="printf 'PROVIDER_MODE=stub\\nOUTBOUND_ENABLED=true\\n'")
        self.assertTrue(failed(r, 7))

    def test_S1_01_A9_operations_down(self):
        self.assertTrue(failed(run("no_operations"), 8))

    def test_S1_01_A10_new_failed_jobs(self):
        self.assertTrue(failed(run(FAILED_JOBS_CMD="echo 2"), 9))

    def test_S1_01_A11_bad_sha_usage(self):
        r = subprocess.run(["bash", SCRIPT, "abc"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)

    def test_S1_01_A12_rehearsal(self):
        r = subprocess.run(["bash", SCRIPT, "--rehearsal"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(r.stdout.count("PASS"), 9)


if __name__ == "__main__":
    unittest.main()
