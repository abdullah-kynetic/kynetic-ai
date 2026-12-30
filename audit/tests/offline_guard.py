"""Shared guard for the offline tests: any real network or subprocess use fails the test.

Never imports or runs audit/scripts/live_probe.py.
"""
import socket
import subprocess
import sys
import unittest
import urllib.request
from unittest import mock


class NetworkAttempt(AssertionError):
    pass


def _blocked(*args, **kwargs):
    raise NetworkAttempt(f"unmocked network/subprocess call blocked: {args[:1]!r}")


class OfflineTestCase(unittest.TestCase):
    def setUp(self) -> None:
        super().setUp()
        for target in ("socket.socket.connect", "socket.create_connection", "socket.getaddrinfo",
                       "urllib.request.urlopen", "subprocess.run", "subprocess.Popen"):
            patcher = mock.patch(target, _blocked)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.addCleanup(self._assert_probe_not_loaded)

    @staticmethod
    def _assert_probe_not_loaded() -> None:
        assert "audit.scripts.live_probe" not in sys.modules, "live_probe must never be imported"
