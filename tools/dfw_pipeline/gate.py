"""Live runs are disabled. Two switches must both be on, and only Abdullah turns them on."""
import os


class LiveDisabled(Exception):
    pass


APPROVAL_ENV = "DFW_PIPELINE_LIVE_APPROVED"
APPROVAL_VALUE = "ABDULLAH-YES-KOS-228"


def require_live(cfg, what):
    if not cfg.get("live", {}).get("enabled"):
        raise LiveDisabled("%s: live runs are disabled in config (live.enabled=false)" % what)
    if os.environ.get(APPROVAL_ENV) != APPROVAL_VALUE:
        raise LiveDisabled("%s: missing explicit approval env %s" % (what, APPROVAL_ENV))
