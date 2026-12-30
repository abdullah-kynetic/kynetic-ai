#!/usr/bin/env python3
"""Offline feature-flag drift checker (KOS-123).

Compares three tracked files and reports differences:
  crm/src/server/env.ts        flag defaults in code (source of truth)
  docs/saas/FLAG-REGISTRY.md   documented flags and defaults
  crm/deploy/env.example       example config (names only; flag keys may carry a default)

Reads only those files. Never reads .env files, never touches os.environ values,
never opens a network connection. Changes nothing. Exit 0 = no errors, 1 = errors,
2 = usage or refused path.
"""
import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ENV_TS = 'crm/src/server/env.ts'
DEFAULT_REGISTRY = 'docs/saas/FLAG-REGISTRY.md'
DEFAULT_EXAMPLE = 'crm/deploy/env.example'

BOOL_RE = re.compile(r'^\s*([A-Z][A-Z0-9_]*):\s*booleanString\.default\((true|false)\)')
PROVIDER_RE = re.compile(r"^\s*(PROVIDER_MODE):\s*z\.enum\(\[([^\]]*)\]\)\.default\('([a-z_]+)'\)")
REGISTRY_ROW_RE = re.compile(r'^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|\s*`([^`]*)`\s*\|')
EXAMPLE_RE = re.compile(r'^([A-Z][A-Z0-9_]*)=(.*)$')
FLAG_VALUES = {'true', 'false'}
# Non-boolean keys the registry tracks (mirrors crm/scripts/flag-registry.ts).
ENUM_FLAGS = {'PROVIDER_MODE'}


class RefusedPath(Exception):
    pass


def read_tracked(path):
    """Read a file, refusing anything that looks like a real env file."""
    p = Path(path)
    name = p.name.lower()
    if name == '.env' or name.startswith('.env.') or name.endswith('.env'):
        raise RefusedPath(f'refusing to read env file: {p.name}')
    return p.read_text(encoding='utf8')


def parse_env_ts(text):
    flags = {}
    for line in text.splitlines():
        m = BOOL_RE.match(line)
        if m:
            flags[m.group(1)] = m.group(2)
            continue
        m = PROVIDER_RE.match(line)
        if m:
            flags[m.group(1)] = m.group(3)
    return flags


def parse_registry(text):
    """Return (flags, module_keys) from the environment-flag table only."""
    flags = {}
    in_env = False
    for line in text.splitlines():
        if line.startswith('## '):
            in_env = line.strip() == '## Environment flags'
            continue
        if not in_env:
            continue
        m = REGISTRY_ROW_RE.match(line)
        if m:
            flags[m.group(1)] = m.group(2)
    return flags


def parse_example(text):
    """Return {key: value}. Values are only kept for true/false so no other value is ever held."""
    out = {}
    for line in text.splitlines():
        if line.lstrip().startswith('#'):
            continue
        m = EXAMPLE_RE.match(line.strip())
        if not m:
            continue
        key, val = m.group(1), m.group(2).strip()
        out[key] = val if (val in FLAG_VALUES or key in ENUM_FLAGS) else None
    return out


def compare(code, registry, example):
    errors, notices = [], []
    for k in sorted(code):
        if k not in registry:
            errors.append({'flag': k, 'kind': 'undocumented', 'detail': f'in env.ts (default {code[k]}) but not in FLAG-REGISTRY.md'})
        elif registry[k] != code[k]:
            errors.append({'flag': k, 'kind': 'registry-default-mismatch', 'detail': f'env.ts default {code[k]}, registry says {registry[k]}'})
    for k in sorted(registry):
        if k not in code:
            errors.append({'flag': k, 'kind': 'stale-registry', 'detail': 'in FLAG-REGISTRY.md but not a flag in env.ts'})
    for k in sorted(example):
        v = example[k]
        if v is None:
            continue
        if k not in code:
            errors.append({'flag': k, 'kind': 'unknown-in-example', 'detail': f'env.example sets {k}={v} but env.ts has no such flag'})
        elif v != code[k]:
            errors.append({'flag': k, 'kind': 'example-default-mismatch', 'detail': f'env.ts default {code[k]}, env.example sets {v}'})
    for k in sorted(code):
        if code[k] == 'live':
            notices.append({'flag': k, 'kind': 'defaults-live', 'detail': f'{k} defaults to live'})
        if code[k] == 'true':
            notices.append({'flag': k, 'kind': 'defaults-on', 'detail': f'{k} defaults to true'})
    missing = sorted(k for k in code if k not in example)
    notices.append({'flag': '*', 'kind': 'not-in-example', 'detail': f'{len(missing)} of {len(code)} code flags are absent from env.example (allowed: they default as in code)'})
    return errors, notices


def run(env_ts, registry, example):
    code = parse_env_ts(read_tracked(env_ts))
    reg = parse_registry(read_tracked(registry))
    ex = parse_example(read_tracked(example))
    errors, notices = compare(code, reg, ex)
    return {'code_flags': len(code), 'registry_flags': len(reg), 'errors': errors, 'notices': notices}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--root', default=str(REPO_ROOT))
    ap.add_argument('--env-ts')
    ap.add_argument('--registry')
    ap.add_argument('--example')
    ap.add_argument('--json', action='store_true')
    a = ap.parse_args(argv)
    root = Path(a.root)
    try:
        res = run(a.env_ts or root / DEFAULT_ENV_TS, a.registry or root / DEFAULT_REGISTRY, a.example or root / DEFAULT_EXAMPLE)
    except RefusedPath as e:
        print(f'flag-check: {e}', file=sys.stderr)
        return 2
    except OSError as e:
        print(f'flag-check: cannot read input: {e.filename}', file=sys.stderr)
        return 2
    if a.json:
        print(json.dumps(res, indent=2))
    else:
        print(f"flag-check: {res['code_flags']} flags in code, {res['registry_flags']} in registry")
        for n in res['notices']:
            print(f"  NOTE  {n['detail']}")
        for e in res['errors']:
            print(f"  ERROR {e['flag']}: {e['kind']}: {e['detail']}")
        print(f"flag-check: {len(res['errors'])} error(s)")
    return 1 if res['errors'] else 0


if __name__ == '__main__':
    sys.exit(main())
