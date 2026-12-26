"""Serve the web build with fixtures isolated to the requesting VT page."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


class VtHandler(SimpleHTTPRequestHandler):
    def do_GET(self):
        url = urlsplit(self.path)
        page = Path(self.translate_path(self.path)) / "index.html"
        uses_store = url.path.rstrip("/") == "/projects" and parse_qs(url.query).get("vt-store") == ["1"]
        if page.is_file() and (url.path.endswith("/") or uses_store):
            # Every page gets the news fixture, so none reads the live news.
            fixtures = [Path("vt/fixtures/news.js")]
            if uses_store:
                fixtures.append(Path("vt/fixtures/asset-store.js"))
            scripts = b"".join(b"<script>" + fixture.read_bytes() + b"</script>" for fixture in fixtures)
            self.send_body("text/html; charset=utf-8", page.read_bytes().replace(b"</head>", scripts + b"</head>"))
        elif url.path == "/vt/sine.wav":
            self.send_body("audio/wav", Path("vt/fixtures/sine.wav").read_bytes())
        else:
            super().do_GET()

    def send_body(self, content_type, body):
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


with ThreadingHTTPServer(("127.0.0.1", 3001), partial(VtHandler, directory="_site")) as server:
    server.serve_forever()
