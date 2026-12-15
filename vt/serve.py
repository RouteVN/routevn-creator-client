"""Serve the web build with optional fixtures isolated to the requesting VT page."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


class VtHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        if url.path.rstrip("/") == "/projects" and parse_qs(url.query).get("vt-store") == ["1"]:
            page = Path("_site/projects/index.html").read_bytes()
            fixture = Path("vt/fixtures/asset-store.js").read_bytes()
            body = page.replace(b"</head>", b"<script>" + fixture + b"</script></head>")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        elif url.path == "/vt/sine.wav":
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav")
            body = Path("vt/fixtures/sine.wav").read_bytes()
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            super().do_GET()


with ThreadingHTTPServer(("127.0.0.1", 3001), partial(VtHandler, directory="_site")) as server:
    server.serve_forever()
