#!/usr/bin/env python3
"""Offline checker for colliding Drizzle migration numbers (KOS-95).

Compares what each git ref adds under crm/drizzle/ against a base ref and
reports duplicate numeric prefixes (within a ref, against the base, and
across refs) plus journal/SQL mismatches.

Read only: it runs `git rev-parse`, `git diff --name-status`, `git ls-tree`
and `git show <ref>:crm/drizzle/meta/_journal.json`. It never fetches,
merges, checks out or writes to any ref. Standard library only.

Usage:
  python3 tools/migration-check/migration_check.py [--repo DIR] [--base origin/main] [ref ...]
Exit code: 0 clean, 1 collisions or errors found, 2 usage or git failure.
A ref that does not resolve is retried as origin/<ref>.
With no refs, only the base is checked.
"""
import argparse
import json
import os
import re
import subprocess
import sys

MIG_DIR = "crm/drizzle"
JOURNAL = MIG_DIR + "/meta/_journal.json"
NAME_RE = re.compile(r"^(\d+)_.+\.sql$")


class GitError(Exception):
    pass


def git(repo, *args):
    p = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True)
    if p.returncode != 0:
        raise GitError("git %s: %s" % (" ".join(args), p.stderr.strip()))
    return p.stdout


def resolve(repo, ref):
    for cand in (ref, "origin/" + ref):
        p = subprocess.run(["git", "-C", repo, "rev-parse", "--verify", "--quiet",
                            cand + "^{commit}"], capture_output=True, text=True)
        if p.returncode == 0:
            return cand
    raise GitError("cannot resolve ref %r (tried %r and origin/%s)" % (ref, ref, ref))


def sql_names(repo, ref):
    out = git(repo, "ls-tree", "--name-only", ref, MIG_DIR + "/")
    return sorted(os.path.basename(x) for x in out.splitlines() if x.endswith(".sql"))


def read_journal(repo, ref):
    """Return (entries, errors). Never raises on bad content."""
    try:
        raw = git(repo, "show", "%s:%s" % (ref, JOURNAL))
    except GitError:
        return [], ["journal missing at %s" % JOURNAL]
    try:
        data = json.loads(raw)
        entries = data["entries"]
        if not isinstance(entries, list):
            raise ValueError("entries is not a list")
        for e in entries:
            if not isinstance(e, dict) or not isinstance(e.get("tag"), str):
                raise ValueError("entry without string tag: %r" % (e,))
    except (ValueError, KeyError, TypeError) as ex:
        return [], ["journal is not valid: %s" % ex]
    return entries, []


def prefix(name):
    m = NAME_RE.match(name)
    return m.group(1) if m else None


def dupes(items):
    seen = {}
    for i in items:
        seen[i] = seen.get(i, 0) + 1
    return sorted(k for k, v in seen.items() if v > 1)


def check_tree(repo, ref):
    """Self-consistency of one ref: journal vs files, duplicate prefixes/tags."""
    errors, warnings = [], []
    entries, jerr = read_journal(repo, ref)
    errors += jerr
    files = sql_names(repo, ref)
    tags = [e["tag"] for e in entries]
    stems = [f[:-4] for f in files]
    for t in dupes(tags):
        errors.append("journal lists tag %s more than once" % t)
    for t in sorted(set(tags) - set(stems)):
        errors.append("journal entry %s has no SQL file" % t)
    for s in sorted(set(stems) - set(tags)):
        errors.append("SQL file %s.sql has no journal entry" % s)
    for f in files:
        if prefix(f) is None:
            errors.append("SQL file %s does not match NNNN_name.sql" % f)
    by_prefix = {}
    for f in files:
        p = prefix(f)
        if p is not None:
            by_prefix.setdefault(p, []).append(f)
    for p, fs in sorted(by_prefix.items()):
        if len(fs) > 1:
            errors.append("duplicate prefix %s: %s" % (p, ", ".join(fs)))
    idxs = [e.get("idx") for e in entries]
    d = dupes(idxs)
    if d:
        warnings.append("journal has %d duplicate idx values (drizzle ignores idx; tag and when matter)" % len(d))
    whens = [e.get("when") for e in entries]
    bad = sum(1 for a, b in zip(whens, whens[1:])
              if isinstance(a, int) and isinstance(b, int) and b <= a)
    if bad:
        warnings.append("journal 'when' is not increasing in %d places" % bad)
    return errors, warnings, entries, files


def check_ref(repo, base, ref, base_entries, base_files):
    """What `ref` adds relative to base, and whether that is self-consistent."""
    res = {"ref": ref, "added": {}, "errors": [], "warnings": [], "whens": {}}
    status = git(repo, "diff", "--name-status", "--no-renames", "%s...%s" % (base, ref), "--", MIG_DIR + "/")
    added_sql, journal_changed = [], False
    for line in status.splitlines():
        st, path = line.split("\t", 1)
        name = os.path.basename(path)
        if path == JOURNAL:
            journal_changed = True
        elif path.endswith(".sql") and path.startswith(MIG_DIR + "/") and "/" not in path[len(MIG_DIR) + 1:]:
            if st == "A":
                added_sql.append(name)
            else:
                res["errors"].append("existing migration %s was %s (must not change)" % (name, {"M": "modified", "D": "deleted"}.get(st, st)))
    entries, jerr = read_journal(repo, ref)
    res["errors"] += jerr
    base_tags = [e["tag"] for e in base_entries]
    tags = [e["tag"] for e in entries]
    if not jerr:
        for t in base_tags:
            if t not in tags:
                res["errors"].append("journal entry %s from base was removed" % t)
        added_entries = [e for e in entries if e["tag"] not in set(base_tags)]
        added_tags = [e["tag"] for e in added_entries]
        for t in dupes(tags):
            res["errors"].append("journal lists tag %s more than once" % t)
        stems = {f[:-4] for f in added_sql}
        for t in sorted(set(added_tags) - stems):
            res["errors"].append("journal entry %s has no added SQL file" % t)
        for s in sorted(stems - set(added_tags)):
            res["errors"].append("added SQL %s.sql has no journal entry" % s)
        if added_sql and not journal_changed:
            res["errors"].append("SQL added but meta/_journal.json not changed")
        base_whens = [e["when"] for e in base_entries if isinstance(e.get("when"), int)]
        for e in added_entries:
            w = e.get("when")
            res["whens"][e["tag"]] = w
            if not isinstance(w, int):
                res["errors"].append("journal entry %s has no integer 'when'" % e["tag"])
            elif base_whens and w <= max(base_whens):
                res["warnings"].append("entry %s 'when' %d is not newer than base's latest (%d); drizzle could skip it" % (e["tag"], w, max(base_whens)))
        base_idx = {e.get("idx") for e in base_entries}
        for e in added_entries:
            if e.get("idx") in base_idx:
                res["warnings"].append("entry %s reuses idx %s" % (e["tag"], e.get("idx")))
    for f in added_sql:
        p = prefix(f)
        if p is None:
            res["errors"].append("added SQL %s does not match NNNN_name.sql" % f)
            continue
        res["added"].setdefault(p, []).append(f)
    for p, fs in sorted(res["added"].items()):
        if len(fs) > 1:
            res["errors"].append("branch adds duplicate prefix %s: %s" % (p, ", ".join(fs)))
        for b in base_files:
            if prefix(b) == p:
                res["errors"].append("added %s collides with %s already on base" % (", ".join(fs), b))
    return res


def blob(repo, ref, name):
    return git(repo, "rev-parse", "%s:%s/%s" % (ref, MIG_DIR, name)).strip()


def cross_collisions(repo, results):
    """Prefixes added by more than one ref with different files."""
    out = []
    prefixes = sorted({p for r in results for p in r["added"]})
    for p in prefixes:
        owners = []  # (ref, filename, blob)
        for r in results:
            for f in r["added"].get(p, []):
                owners.append((r["ref"], f, blob(repo, r["ref"], f)))
        distinct = {(f, b) for _, f, b in owners}
        if len(distinct) > 1:
            out.append((p, owners))
    return out


def shared(repo, results):
    """Same file, same content on several refs: stacked branches, not a collision."""
    out = {}
    for r in results:
        for p, fs in r["added"].items():
            for f in fs:
                out.setdefault((p, f, blob(repo, r["ref"], f)), []).append(r["ref"])
    return sorted((p, f, refs) for (p, f, _), refs in out.items() if len(refs) > 1)


def run(repo, base, refs, out=sys.stdout):
    base = resolve(repo, base)
    refs = [resolve(repo, r) for r in refs]
    problems = 0
    berr, bwarn, bentries, bfiles = check_tree(repo, base)
    print("base %s: %d migrations, %d journal entries" % (base, len(bfiles), len(bentries)), file=out)
    for w in bwarn:
        print("  warning (existing on base): %s" % w, file=out)
    for e in berr:
        print("  ERROR: %s" % e, file=out)
        problems += 1
    results = [check_ref(repo, base, r, bentries, bfiles) for r in refs]
    for r in results:
        added = sorted(f for fs in r["added"].values() for f in fs)
        print("\n%s adds: %s" % (r["ref"], ", ".join(added) or "(no migrations)"), file=out)
        for w in r["warnings"]:
            print("  warning: %s" % w, file=out)
        for e in r["errors"]:
            print("  ERROR: %s" % e, file=out)
            problems += 1
    if len(results) > 1:
        cols = cross_collisions(repo, results)
        for p, owners in cols:
            problems += 1
            print("\nCOLLISION %s:" % p, file=out)
            files = {}
            for ref, f, b in owners:
                files.setdefault((f, b), []).append(ref)
            for (f, _), rs in sorted(files.items()):
                print("  %s  (on %s)" % (f, ", ".join(rs)), file=out)
        seen = {}
        for r in results:
            for tag, w in r["whens"].items():
                seen.setdefault(w, {}).setdefault(tag, []).append(r["ref"])
        for w, tags in sorted(seen.items(), key=lambda kv: str(kv[0])):
            if len(tags) > 1:
                print("\nwarning: different migrations share journal 'when' %s (%s); after one merges, drizzle may skip the other"
                      % (w, ", ".join(sorted(tags))), file=out)
        for p, f, rs in shared(repo, results):
            print("\nshared (same file, same content, stacked branches, not a collision): %s on %s" % (f, ", ".join(rs)), file=out)
    print("\n%s" % ("FAIL: %d problem(s)" % problems if problems else "OK: no collisions or journal problems"), file=out)
    return 1 if problems else 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("refs", nargs="*")
    ap.add_argument("--repo", default=".")
    ap.add_argument("--base", default="origin/main")
    a = ap.parse_args(argv)
    try:
        return run(a.repo, a.base, a.refs)
    except GitError as ex:
        print("error: %s" % ex, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
