#!/usr/bin/env python3
"""Offline real-name / contact-detail checker for the sample remodeler demo (KOS-86).

Usage: check.py [--denylist FILE] [--json] PATH [PATH ...]
Denylist: one name per line, '#' comments allowed. Matched case-insensitively on word boundaries.
Flags: denylisted names, emails outside example.com/.org/.net, phones outside 555-0100..0199,
external URLs (manual review). Exit 1 if any finding, 0 if clean, 2 on usage error.
Offline only: no network calls.
"""
import argparse, json, re, sys
from pathlib import Path

SAFE_EMAIL_DOMAINS = ("example.com", "example.org", "example.net")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)")
PHONE_RE = re.compile(r"(?<![\d.])(?:\+?1[\s.-]?)?\(?([2-9]\d{2})\)?[\s.-]?(\d{3})[\s.-](\d{4})(?![\d])")
URL_RE = re.compile(r"https?://([A-Za-z0-9.-]+)[^\s'\"`)>\]]*")
LOCAL_HOSTS = ("localhost", "127.0.0.1")


def load_denylist(path):
    names = []
    if path:
        for line in Path(path).read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#"):
                names.append(line)
    return names


def host_is_safe(host):
    host = host.lower()
    return host in LOCAL_HOSTS or any(host == d or host.endswith("." + d) for d in SAFE_EMAIL_DOMAINS)


def scan_text(text, name, denylist):
    findings = []
    pats = [(n, re.compile(r"(?<!\w)" + re.escape(n) + r"(?!\w)", re.I)) for n in denylist]
    for i, line in enumerate(text.splitlines(), 1):
        for n, p in pats:
            if p.search(line):
                findings.append((name, i, "denylist-name", f"matches denylisted name '{n}'", line.strip()[:160]))
        for m in EMAIL_RE.finditer(line):
            dom = m.group(1).lower()
            if not host_is_safe(dom):
                findings.append((name, i, "email", f"email domain '{dom}' is not example.com/.org/.net", m.group(0)))
        for m in PHONE_RE.finditer(line):
            if not (m.group(2) == "555" and m.group(3).startswith("01")):
                findings.append((name, i, "phone", "phone is outside fictional 555-0100..0199 range", m.group(0)))
        for m in URL_RE.finditer(line):
            if not host_is_safe(m.group(1)):
                findings.append((name, i, "external-url", f"external URL host '{m.group(1)}', review manually", m.group(0)[:120]))
    return findings


def scan_file(path, denylist):
    p = Path(path)
    try:
        text = p.read_text(encoding="utf-8")
    except (UnicodeDecodeError, OSError):
        return []
    return scan_text(text, str(path), denylist)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("paths", nargs="+")
    ap.add_argument("--denylist")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    deny = load_denylist(a.denylist)
    out = []
    for path in a.paths:
        if not Path(path).is_file():
            print(f"skip (not a file): {path}", file=sys.stderr)
            continue
        out += scan_file(path, deny)
    if a.json:
        print(json.dumps([dict(zip(("file", "line", "kind", "reason", "text"), f)) for f in out], indent=1))
    else:
        for f, ln, kind, reason, text in out:
            print(f"{f}:{ln}: [{kind}] {reason}: {text}")
        print(f"{len(out)} finding(s)", file=sys.stderr)
    return 1 if out else 0


if __name__ == "__main__":
    sys.exit(main())
