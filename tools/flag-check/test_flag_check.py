import contextlib
import io
import json
import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import flag_check as fc

ENV_TS = """
  OUTBOUND_ENABLED: booleanString.default(false),
  NEW_THING_ENABLED: booleanString.default(false),
  PROVIDER_MODE: z.enum(['live', 'stub']).default('live'),
  SOME_URL: z.string().optional(),
"""
REGISTRY = """# Flag registry

## Environment flags

| Flag | Default | Owner | What turns it on |
|---|---|---|---|
| `OUTBOUND_ENABLED` | `false` | X | y |
| `PROVIDER_MODE` | `live` | X | y |

## Outbound modules (per client)

| Module key | Default | Owner | What turns it on |
|---|---|---|---|
| `crm` | off | X | y |
"""
EXAMPLE = "# comment\nSOME_URL=\nOUTBOUND_ENABLED=false\nPROVIDER_MODE=live\n"


def boom(*a, **k):
    raise AssertionError('network call attempted')


class Base(unittest.TestCase):
    def setUp(self):
        for target in ('socket.socket', 'socket.create_connection', 'socket.getaddrinfo'):
            p = patch(target, boom)
            p.start()
            self.addCleanup(p.stop)
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__('shutil').rmtree(self.tmp, ignore_errors=True))

    def write(self, name, text):
        p = self.tmp / name
        p.write_text(text, encoding='utf8')
        return str(p)

    def cli(self, env_ts, reg, ex, *extra):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = fc.main(['--env-ts', env_ts, '--registry', reg, '--example', ex, *extra])
        return code, out.getvalue(), err.getvalue()


class SyntheticTests(Base):
    def test_network_is_blocked(self):
        with self.assertRaises(AssertionError):
            socket.create_connection(('example.com', 80))

    def test_undocumented_flag_reported_and_exit_nonzero(self):
        code, out, _ = self.cli(self.write('e.ts', ENV_TS), self.write('r.md', REGISTRY), self.write('x', EXAMPLE))
        self.assertEqual(code, 1)
        self.assertIn('NEW_THING_ENABLED: undocumented', out)

    def test_clean_fixture_exits_zero_and_notes_live_default(self):
        ts = ENV_TS.replace("  NEW_THING_ENABLED: booleanString.default(false),\n", '')
        code, out, _ = self.cli(self.write('e.ts', ts), self.write('r.md', REGISTRY), self.write('x', EXAMPLE))
        self.assertEqual(code, 0)
        self.assertIn('PROVIDER_MODE defaults to live', out)

    def test_registry_default_mismatch(self):
        reg = REGISTRY.replace('| `OUTBOUND_ENABLED` | `false`', '| `OUTBOUND_ENABLED` | `true`')
        ts = ENV_TS.replace("  NEW_THING_ENABLED: booleanString.default(false),\n", '')
        code, out, _ = self.cli(self.write('e.ts', ts), self.write('r.md', reg), self.write('x', EXAMPLE))
        self.assertEqual(code, 1)
        self.assertIn('registry-default-mismatch', out)

    def test_stale_registry_entry(self):
        reg = REGISTRY.replace('| `PROVIDER_MODE`', '| `GONE_ENABLED` | `false` | X | y |\n| `PROVIDER_MODE`')
        ts = ENV_TS.replace("  NEW_THING_ENABLED: booleanString.default(false),\n", '')
        _, out, _ = self.cli(self.write('e.ts', ts), self.write('r.md', reg), self.write('x', EXAMPLE))
        self.assertIn('GONE_ENABLED: stale-registry', out)

    def test_example_mismatch_and_unknown(self):
        ts = ENV_TS.replace("  NEW_THING_ENABLED: booleanString.default(false),\n", '')
        ex = EXAMPLE + "OUTBOUND_ENABLED=true\nMYSTERY_FLAG=false\n"
        # later duplicate wins in parser: OUTBOUND_ENABLED=true
        _, out, _ = self.cli(self.write('e.ts', ts), self.write('r.md', REGISTRY), self.write('x', ex))
        self.assertIn('example-default-mismatch', out)
        self.assertIn('MYSTERY_FLAG: unknown-in-example', out)

    def test_module_table_ignored(self):
        flags = fc.parse_registry(REGISTRY)
        self.assertNotIn('crm', flags)

    def test_example_secret_values_never_held(self):
        parsed = fc.parse_example('API_KEY=sk_live_SECRET123\nOUTBOUND_ENABLED=false\n')
        self.assertIsNone(parsed['API_KEY'])
        self.assertEqual(parsed['OUTBOUND_ENABLED'], 'false')

    def test_refuses_env_files(self):
        for name in ('.env', '.env.production', 'prod.env'):
            path = self.write(name, 'X=1\n')
            with self.assertRaises(fc.RefusedPath):
                fc.read_tracked(path)
        code, _, err = self.cli(self.write('.env', 'A=1'), self.write('r.md', REGISTRY), self.write('x', EXAMPLE))
        self.assertEqual(code, 2)
        self.assertIn('refusing', err)

    def test_missing_file_exit_2(self):
        code, _, _ = self.cli(str(self.tmp / 'nope.ts'), self.write('r.md', REGISTRY), self.write('x', EXAMPLE))
        self.assertEqual(code, 2)

    def test_json_output(self):
        _, out, _ = self.cli(self.write('e.ts', ENV_TS), self.write('r.md', REGISTRY), self.write('x', EXAMPLE), '--json')
        data = json.loads(out)
        self.assertEqual(data['errors'][0]['flag'], 'NEW_THING_ENABLED')


class RepoTests(Base):
    """Read-only runs against the tracked repo files."""

    def test_repo_lists_provider_mode_live(self):
        code, out, _ = self.cli(*[str(fc.REPO_ROOT / p) for p in (fc.DEFAULT_ENV_TS, fc.DEFAULT_REGISTRY, fc.DEFAULT_EXAMPLE)])
        self.assertIn('PROVIDER_MODE defaults to live', out)
        self.assertGreater(len(fc.parse_env_ts((fc.REPO_ROOT / fc.DEFAULT_ENV_TS).read_text())), 40)

    def test_repo_code_and_registry_agree(self):
        res = fc.run(*[fc.REPO_ROOT / p for p in (fc.DEFAULT_ENV_TS, fc.DEFAULT_REGISTRY, fc.DEFAULT_EXAMPLE)])
        kinds = {e['kind'] for e in res['errors']}
        self.assertNotIn('undocumented', kinds)
        self.assertNotIn('registry-default-mismatch', kinds)
        self.assertNotIn('stale-registry', kinds)

    def test_no_flag_defaults_changed(self):
        code = fc.parse_env_ts((fc.REPO_ROOT / fc.DEFAULT_ENV_TS).read_text())
        self.assertEqual(code['OUTBOUND_ENABLED'], 'false')
        self.assertEqual(code['PROVIDER_MODE'], 'live')


if __name__ == '__main__':
    unittest.main()
