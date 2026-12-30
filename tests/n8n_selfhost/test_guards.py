"""The guards themselves must work, otherwise 'offline' means nothing."""
import socket
import urllib.request

import pytest

from conftest import NetworkBlocked


def test_socket_connect_is_blocked():
    with pytest.raises(NetworkBlocked):
        socket.create_connection(("example.com", 443))


def test_urlopen_is_blocked():
    with pytest.raises(NetworkBlocked):
        urllib.request.urlopen("https://example.invalid/")


def test_dns_is_blocked():
    with pytest.raises(NetworkBlocked):
        socket.getaddrinfo("example.invalid", 443)


def test_reading_a_dot_env_file_is_refused(tmp_path):
    p = tmp_path / ".env"
    with pytest.raises(AssertionError, match=r"\.env"):
        p.read_text()
    with pytest.raises(AssertionError, match=r"\.env"):
        open(p)
