"""Offline guards shared by the n8n self-host tests.

Every test in this folder runs with:
  * all sockets blocked (any real network attempt fails the test),
  * urllib.request.urlopen replaced by a function that fails unless a test installs a fake,
  * reads of any file named ".env" refused (the real repo .env is never opened),
  * subprocess calls to docker/age/rclone through PATH replaced by fakes in the backup tests only.
"""
import builtins
import pathlib
import socket
import urllib.request

import pytest

REPO = pathlib.Path(__file__).resolve().parents[2]


class NetworkBlocked(AssertionError):
    pass


@pytest.fixture(autouse=True)
def offline_guards(monkeypatch):
    def no_net(*a, **k):
        raise NetworkBlocked(f"network access attempted: {a!r}")

    monkeypatch.setattr(socket.socket, "connect", no_net)
    monkeypatch.setattr(socket, "create_connection", no_net)
    monkeypatch.setattr(socket, "getaddrinfo", no_net)
    monkeypatch.setattr(urllib.request, "urlopen", no_net)

    real_read_text = pathlib.Path.read_text
    real_open = builtins.open

    def is_env(p):
        return pathlib.PurePath(str(p)).name == ".env"

    def guarded_read_text(self, *a, **k):
        if is_env(self):
            raise AssertionError(f"test tried to read a .env file: {self}")
        return real_read_text(self, *a, **k)

    def guarded_open(file, *a, **k):
        if isinstance(file, (str, bytes, pathlib.PurePath)) and is_env(file if not isinstance(file, bytes) else file.decode()):
            raise AssertionError(f"test tried to open a .env file: {file}")
        return real_open(file, *a, **k)

    monkeypatch.setattr(pathlib.Path, "read_text", guarded_read_text)
    monkeypatch.setattr(builtins, "open", guarded_open)
