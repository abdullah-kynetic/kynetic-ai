import socket
import subprocess
import urllib.request
from .offline_guard import NetworkAttempt, OfflineTestCase


class GuardTests(OfflineTestCase):
    def test_network_and_subprocess_are_blocked(self):
        with self.assertRaises(NetworkAttempt): urllib.request.urlopen("https://example.com")
        with self.assertRaises(NetworkAttempt): socket.create_connection(("example.com", 443))
        with self.assertRaises(NetworkAttempt): socket.getaddrinfo("example.com", 443)
        with self.assertRaises(NetworkAttempt): subprocess.run(["node", "--version"])
