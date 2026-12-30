"""python3 -m dfw_pipeline dryrun | run-fixtures [--out DIR] | live (refused unless approved)"""
import argparse, datetime, json, os, socket, sys

HERE = os.path.dirname(os.path.abspath(__file__))


def block_network():
    def boom(*a, **k):
        raise RuntimeError("network blocked: this command runs offline only")
    socket.socket.connect = boom
    socket.getaddrinfo = boom


def load_config(path=None):
    with open(path or os.path.join(HERE, "config.json")) as f:
        return json.load(f)


def main(argv=None):
    ap = argparse.ArgumentParser(prog="dfw_pipeline")
    ap.add_argument("cmd", choices=["dryrun", "run-fixtures", "live"])
    ap.add_argument("--config")
    ap.add_argument("--out", default=os.path.join(HERE, "out", "fixture-run"))
    ap.add_argument("--today", default=datetime.date.today().isoformat())
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args(argv)
    cfg = load_config(a.config)
    if a.cmd == "live":
        from .gate import require_live
        require_live(cfg, "live run")
        print("Live runs are not wired up. They need Abdullah's approved run plan.", file=sys.stderr)
        return 2
    block_network()
    if a.cmd == "dryrun":
        from .dryrun import estimate, render
        est = estimate(cfg)
        print(json.dumps(est, indent=2) if a.json else render(est))
        return 0
    from .budget import Budget
    from .firecrawl import FixtureFirecrawl
    from .gov import FixtureGov
    from .treg import FixtureTreg, FreeOnlyTreg
    from .pipeline import run
    fx = os.path.join(HERE, "fixtures")
    load = lambda n: json.load(open(os.path.join(fx, n)))
    client = FixtureFirecrawl(cfg, Budget(cfg), fx)       # fixture runs never touch the real ledger file
    s = run(cfg, client, FixtureGov(load("gov.json")), FreeOnlyTreg(FixtureTreg(load("treg.json"))), a.out, a.today)
    print("SYNTHETIC fixture run: %d reports, %d excluded before enrichment, credits %s" % (
        len(s["reports"]), len(s["excluded_before_enrichment"]), s["credits"]))
    print("Output: " + a.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
