"""Fake portal for verify-deploy tests. Usage: fake_portal.py <port-file> <sha> [mode]
mode is a comma list of: db_fail, worker_stale, health_500, no_operations."""
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

port_file, sha = sys.argv[1], sys.argv[2]
modes = set((sys.argv[3] if len(sys.argv) > 3 else "").split(","))


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path == "/api/health":
            db = "fail" if "db_fail" in modes else "ok"
            wk = "stale" if "worker_stale" in modes else "ok"
            bad = "health_500" in modes or db != "ok" or wk != "ok"
            body = json.dumps({"status": "degraded" if bad else "ok", "commit": sha,
                               "checks": {"database": db, "worker": wk}}).encode()
            self.send_response(503 if bad else 200)
        elif self.path == "/sign-in":
            body = b"sign in"
            self.send_response(200)
        elif self.path == "/admin/operations":
            body = b""
            self.send_response(500 if "no_operations" in modes else 307)
        else:
            body = b""
            self.send_response(404)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


srv = HTTPServer(("127.0.0.1", 0), H)
with open(port_file, "w") as f:
    f.write(str(srv.server_port))
srv.serve_forever()
