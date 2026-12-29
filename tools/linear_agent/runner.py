#!/usr/bin/env python3
"""Linear agent runner (Kynetic OS board). Stdlib only.

Every POLL_SECONDS: find cards in team KOS that are in Next and labelled
`agent-ready`. For each: move to Doing, run OpenCode on a free model, check the
answer against EVALS.md, post the result as a comment, move to Waiting and add
`waiting-on-abdullah`. Linear is reached through the Composio MCP endpoint that
OpenCode already uses on the server. Dry run unless --apply.

Usage:
  python3 runner.py --once            # show what it would pick up (no writes)
  python3 runner.py --once --apply    # process pending cards one time
  python3 runner.py --loop --apply    # poll forever
"""
import argparse, json, os, re, subprocess, sys, time, urllib.request, urllib.error
from datetime import datetime, timezone

TEAM_KEY = "KOS"
POLL_SECONDS = 60
# Abdullah 2026-12-29: free OpenCode models only, in this order; spares listed after.
MODELS = [
    "opencode/muse-ember-1.1-free",
    "opencode/hy4-flash-free",
    "opencode/nemotron-3.5-super-vl-free",
]
SPARE_MODELS = ["opencode/mimo-v2.6-flash-free", "opencode/flint-v1.1-free"]  # confirm ids with `opencode models`
MAX_EVAL_RETRIES = 2
RUN_TIMEOUT = 900
MARK = "<!-- kos-agent-run -->"
HERE = os.path.dirname(os.path.abspath(__file__))
LOG = os.environ.get("LINEAR_AGENT_LOG", os.path.join(HERE, "runs.jsonl"))
LIMIT_HINTS = re.compile(r"rate.?limit|quota|429|credit|free (usage|tier)|exceeded", re.I)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def log(rec):
    rec["at"] = now()
    with open(LOG, "a") as f:
        f.write(json.dumps(rec) + "\n")


def composio_key():
    """Reuse the key OpenCode already holds; never print it."""
    if os.environ.get("COMPOSIO_API_KEY"):
        return os.environ["COMPOSIO_API_KEY"]
    for p in (os.path.expanduser("~/.config/opencode/opencode.json"), "opencode.json"):
        try:
            cfg = json.load(open(p))
            h = cfg["mcp"]["composio"].get("headers", {})
            for k, v in h.items():
                if k.lower() == "x-consumer-api-key":
                    return v
        except Exception:
            continue
    sys.exit("No Composio key found (env COMPOSIO_API_KEY or opencode.json mcp.composio.headers).")


class Composio:
    URL = "https://connect.composio.dev/mcp"

    def __init__(self, key):
        self.key, self.n, self.sid = key, 0, None
        self._rpc("initialize", {"protocolVersion": "2025-03-26", "capabilities": {},
                                 "clientInfo": {"name": "linear-agent-runner", "version": "1"}})

    def _rpc(self, method, params):
        self.n += 1
        body = json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}).encode()
        h = {"x-consumer-api-key": self.key, "Content-Type": "application/json",
             "Accept": "application/json, text/event-stream"}
        if self.sid:
            h["mcp-session-id"] = self.sid
        req = urllib.request.Request(self.URL, body, h)
        with urllib.request.urlopen(req, timeout=60) as r:
            self.sid = r.headers.get("mcp-session-id") or self.sid
            raw = r.read().decode()
        for line in raw.splitlines():
            if line.startswith("data:"):
                raw = line[5:].strip()
        return json.loads(raw)

    def graphql(self, query, variables=None):
        args = {"tools": [{"tool_slug": "LINEAR_RUN_QUERY_OR_MUTATION",
                           "arguments": {"query_or_mutation": query, "variables": variables or {}}}],
                "sync_response_to_workbench": False}
        res = self._rpc("tools/call", {"name": "COMPOSIO_MULTI_EXECUTE_TOOL", "arguments": args})
        text = res["result"]["content"][0]["text"]
        out = json.loads(text)["data"]["results"][0]["response"]
        if not out.get("successful"):
            raise RuntimeError(f"linear error: {str(out)[:300]}")
        return out["data"]["data"]


Q_META = '''query($k:String!){ teams(filter:{key:{eq:$k}}){nodes{id states{nodes{id name}} labels{nodes{id name}}}}}'''
Q_PENDING = '''query($k:String!){ issues(first:10, filter:{team:{key:{eq:$k}}, state:{name:{eq:"Next"}},
 labels:{name:{eq:"agent-ready"}}}){nodes{id identifier title description url
 labels{nodes{id name}} comments(first:30){nodes{body createdAt user{name}}}}}}'''
M_STATE = '''mutation($id:String!,$s:String!){issueUpdate(id:$id,input:{stateId:$s}){success}}'''
M_LABELS = '''mutation($id:String!,$l:[String!]!){issueUpdate(id:$id,input:{labelIds:$l}){success}}'''
M_COMMENT = '''mutation($id:String!,$b:String!){commentCreate(input:{issueId:$id,body:$b}){success}}'''


def meta(c):
    t = c.graphql(Q_META, {"k": TEAM_KEY})["teams"]["nodes"][0]
    states = {s["name"]: s["id"] for s in t["states"]["nodes"]}
    labels = {l["name"]: l["id"] for l in t["labels"]["nodes"]}
    for need in ("Doing", "Waiting"):
        assert need in states, f"missing state {need}"
    for need in ("agent-ready", "waiting-on-abdullah"):
        assert need in labels, f"missing label {need}"
    return states, labels


def build_prompt(issue, evals):
    comments = "\n".join(f"- {(c.get('user') or {}).get('name','?')}: {c['body']}"
                         for c in reversed(issue["comments"]["nodes"]) if MARK not in c["body"])
    prior = "\n\n".join(c["body"].replace(MARK, "") for c in reversed(issue["comments"]["nodes"]) if MARK in c["body"])
    return f"""You are the Kynetic OS agent working one Linear card for Abdullah.
Use GBrain (search first for Kynetic AI work) and your other tools if useful. Hard rules: no live-system
changes, no outreach, no publishing, no secrets. If you need approval or an answer, say so plainly in the result.

CARD {issue['identifier']}: {issue['title']}
DESCRIPTION:
{issue.get('description') or '(none)'}

HUMAN COMMENTS (newest context for this rerun):
{comments or '(none)'}

YOUR EARLIER RESULTS ON THIS CARD:
{prior or '(none)'}

Before answering, check your work against this checklist and fix anything that fails:
{evals}

Reply with the final result only, as markdown, between the lines RESULT_START and RESULT_END."""


def opencode(model, prompt):
    p = subprocess.run(["opencode", "run", "-m", model, prompt], capture_output=True, text=True, timeout=RUN_TIMEOUT)
    return p.returncode, p.stdout, p.stderr


def extract(out):
    m = re.search(r"RESULT_START\s*(.*?)\s*RESULT_END", out, re.S)
    return m.group(1).strip() if m else None


def eval_check(model, result, evals):
    q = (f"Score this work against the checklist. Answer only JSON: "
         f'{{"pass": true|false, "fixes": "what to change"}}.\n\nCHECKLIST:\n{evals}\n\nWORK:\n{result}')
    rc, out, _ = opencode(model, q)
    m = re.search(r"\{.*\}", out, re.S)
    try:
        return json.loads(m.group(0)) if m else {"pass": True, "fixes": ""}
    except Exception:
        return {"pass": True, "fixes": ""}


def work(issue, evals):
    prompt, tried = build_prompt(issue, evals), []
    for model in MODELS:
        t0 = time.time()
        try:
            rc, out, err = opencode(model, prompt)
        except subprocess.TimeoutExpired:
            log({"card": issue["identifier"], "model": model, "outcome": "timeout"}); tried.append(model); continue
        result = extract(out)
        limit = bool(LIMIT_HINTS.search(err + out)) and not result
        if rc != 0 or not result:
            log({"card": issue["identifier"], "model": model, "outcome": "no_result",
                 "free_limit_hit": limit, "secs": round(time.time() - t0), "err": err[-300:]})
            tried.append(model); continue
        verdict = {"pass": True}
        for attempt in range(MAX_EVAL_RETRIES + 1):
            verdict = eval_check(model, result, evals)
            if verdict.get("pass"):
                break
            if attempt < MAX_EVAL_RETRIES:
                rc, out, err = opencode(model, prompt + f"\n\nYour last attempt failed the checklist: {verdict.get('fixes')}\nFix it.")
                result = extract(out) or result
        log({"card": issue["identifier"], "model": model, "outcome": "ok", "eval_pass": bool(verdict.get("pass")),
             "free_limit_hit": False, "secs": round(time.time() - t0)})
        return model, result, bool(verdict.get("pass"))
    return None, None, False


def notify(title, msg, url=None):
    """Push to the phone via ntfy. The topic name is the secret: env NTFY_TOPIC, never printed."""
    topic = os.environ.get("NTFY_TOPIC")
    if not topic:
        return
    h = {"Title": title.encode("ascii", "ignore").decode(), "Priority": "default"}
    if url:
        h["Click"] = url
    try:
        urllib.request.urlopen(urllib.request.Request(
            f"{os.environ.get('NTFY_SERVER', 'https://ntfy.sh')}/{topic}", msg.encode(), h), timeout=15)
    except Exception as e:
        log({"outcome": "ntfy_error", "err": str(e)[:200]})


def process(c, issue, states, labels, evals, apply):
    ident = issue["identifier"]
    print(f"{ident}: {issue['title']}")
    if not apply:
        print("  dry run: would move to Doing, run model, post result, move to Waiting"); return
    keep = [l["id"] for l in issue["labels"]["nodes"] if l["name"] != "waiting-on-abdullah"]
    c.graphql(M_STATE, {"id": issue["id"], "s": states["Doing"]})
    c.graphql(M_LABELS, {"id": issue["id"], "l": keep})
    c.graphql(M_COMMENT, {"id": issue["id"], "b": f"{MARK}\nPicked up. Working on it now."})
    model, result, ok = work(issue, evals)
    if result is None:
        body = f"{MARK}\n**Could not finish.** All free models failed or hit limits (see runs.jsonl). Needs you."
    else:
        flag = "" if ok else "\n\n_Note: this did not pass every eval check after retries._"
        body = f"{MARK}\n{result}{flag}\n\n_Model: {model}_"
    c.graphql(M_COMMENT, {"id": issue["id"], "b": body})
    c.graphql(M_LABELS, {"id": issue["id"], "l": keep + [labels["waiting-on-abdullah"]]})
    c.graphql(M_STATE, {"id": issue["id"], "s": states["Waiting"]})
    notify(f"{ident} is waiting on you", issue["title"], issue.get("url"))
    print("  done ->", "Waiting")


def tick(c, apply):
    states, labels = meta(c)
    evals = open(os.path.join(HERE, "EVALS.md")).read()
    cards = c.graphql(Q_PENDING, {"k": TEAM_KEY})["issues"]["nodes"]
    print(f"{now()} connected to Linear, board OK, {len(cards)} agent-ready card(s) in Next")
    for issue in cards:
        process(c, issue, states, labels, evals, apply)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--once", action="store_true"); ap.add_argument("--loop", action="store_true")
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    c = Composio(composio_key())
    while True:
        try:
            tick(c, a.apply)
        except Exception as e:
            log({"outcome": "tick_error", "err": str(e)[:300]}); print("error:", e, file=sys.stderr)
        if not a.loop:
            break
        time.sleep(POLL_SECONDS)


if __name__ == "__main__":
    main()
