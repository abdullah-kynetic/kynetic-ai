import json, os, socket, unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_cfg():
    with open(os.path.join(HERE, "config.json")) as f:
        return json.load(f)


class NoNetwork(unittest.TestCase):
    """Any test deriving from this fails loudly if code opens a socket."""

    def setUp(self):
        self._orig = socket.socket.connect
        self._orig_gai = socket.getaddrinfo

        def boom(*a, **k):
            raise AssertionError("network access attempted in test")
        socket.socket.connect = boom
        socket.getaddrinfo = boom

    def tearDown(self):
        socket.socket.connect = self._orig
        socket.getaddrinfo = self._orig_gai
