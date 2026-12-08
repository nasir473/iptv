#!/usr/bin/env python3
"""Multi-threaded HTTP server for StreamSphere IPTV UI, catalog API, and CORS/header stream proxy."""

import gzip
import json
import mimetypes
import os
import re
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import build_catalog
import check_streams

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
CATALOG_PATH = BASE_DIR / "data" / "catalog.json"

DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# Permissive SSL context for upstream IPTV streams with legacy/self-signed certs
SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

_catalog_lock = threading.Lock()
_catalog_cache = {"raw": None, "gzip": None}

_check_lock = threading.Lock()
_check_state = {
    "running": False,
    "done": 0,
    "total": 0,
    "active": 0,
    "offline": 0,
    "elapsed": 0.0,
    "checkedAt": None,
    "error": None,
}


def load_catalog_bytes():
    with _catalog_lock:
        if _catalog_cache["raw"] is None:
            if not CATALOG_PATH.exists():
                if not (build_catalog.DATA_DIR / "index.m3u").exists() or not (build_catalog.DATA_DIR / "channels.json").exists():
                    print("Catalog sources not found locally; downloading latest iptv-org playlists...", flush=True)
                    build_catalog.download_sources()
                build_catalog.build_catalog()
            raw = CATALOG_PATH.read_bytes()
            _catalog_cache["raw"] = raw
            _catalog_cache["gzip"] = gzip.compress(raw, compresslevel=6)
        return _catalog_cache["raw"], _catalog_cache["gzip"]


def invalidate_catalog_cache():
    with _catalog_lock:
        _catalog_cache["raw"] = None
        _catalog_cache["gzip"] = None


def make_proxy_url(target_url: str, ref: str = "", ua: str = "") -> str:
    params = {"url": target_url}
    if ref:
        params["ref"] = ref
    if ua:
        params["ua"] = ua
    return "/api/proxy?" + urllib.parse.urlencode(params)


def rewrite_m3u8(content: str, base_url: str, ref: str = "", ua: str = "") -> str:
    out_lines = []
    uri_attr_re = re.compile(r'URI="([^"]+)"')

    for line in content.splitlines():
        stripped = line.strip()
        if not stripped:
            out_lines.append(line)
            continue
        if stripped.startswith("#"):
            # Rewrite URI="..." inside tags like #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA
            if 'URI="' in stripped:
                def _repl(match):
                    abs_u = urllib.parse.urljoin(base_url, match.group(1))
                    return f'URI="{make_proxy_url(abs_u, ref, ua)}"'
                line = uri_attr_re.sub(_repl, line)
            out_lines.append(line)
        else:
            abs_u = urllib.parse.urljoin(base_url, stripped)
            out_lines.append(make_proxy_url(abs_u, ref, ua))
    return "\n".join(out_lines) + "\n"


def rewrite_mpd(content: str, base_url: str, ref: str = "", ua: str = "") -> str:
    # Ensure relative BaseURL resolves via proxy if not already absolute
    if "<BaseURL>" in content:
        def _repl_base(m):
            inner = m.group(1).strip()
            abs_u = urllib.parse.urljoin(base_url, inner)
            return f"<BaseURL>{make_proxy_url(abs_u, ref, ua)}</BaseURL>"
        return re.sub(r"<BaseURL>([^<]+)</BaseURL>", _repl_base, content)
    return content


class IPTVHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        # Quiet noisy segment logs; print errors only
        if args and len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            sys.stderr.write(f"[HTTP] {self.address_string()} - {format % args}\n")

    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "*")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/health":
            self.send_response(200)
            self.send_cors_headers()
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
        else:
            self.send_response(200)
            self.send_cors_headers()
            self.end_headers()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path == "/api/refresh":
            self.handle_refresh()
        elif parsed.path == "/api/check":
            self.handle_start_check()
        else:
            self.send_json(404, {"error": "Not found"})

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == "/api/catalog":
            self.handle_catalog()
        elif path == "/api/check/status":
            with _check_lock:
                snapshot = dict(_check_state)
            self.send_json(200, snapshot)
        elif path == "/api/proxy":
            self.handle_proxy(parsed.query)
        elif path == "/api/health":
            self.send_json(200, {"status": "ok"})
        else:
            self.handle_static(path)

    def send_json(self, code: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_catalog(self):
        raw, gz = load_catalog_bytes()
        accept_enc = self.headers.get("Accept-Encoding", "")
        use_gzip = "gzip" in accept_enc
        body = gz if use_gzip else raw

        self.send_response(200)
        self.send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def handle_refresh(self):
        try:
            build_catalog.download_sources()
            cat = build_catalog.build_catalog()
            invalidate_catalog_cache()
            self.send_json(200, {"ok": True, "totalChannels": cat["meta"]["totalChannels"]})
        except Exception as exc:
            self.send_json(500, {"ok": False, "error": str(exc)})

    def handle_start_check(self):
        with _check_lock:
            if _check_state["running"]:
                self.send_json(200, {"ok": True, "alreadyRunning": True, **_check_state})
                return
            _check_state.update({
                "running": True,
                "done": 0,
                "total": 0,
                "active": 0,
                "offline": 0,
                "elapsed": 0.0,
                "error": None,
            })

        def _worker():
            def _on_progress(done, total, active, offline, elapsed):
                with _check_lock:
                    _check_state.update({
                        "done": done,
                        "total": total,
                        "active": active,
                        "offline": offline,
                        "elapsed": round(elapsed, 1),
                    })

            try:
                catalog, _, elapsed = check_streams.run_health_check(progress_cb=_on_progress)
                invalidate_catalog_cache()
                meta = catalog["meta"]
                with _check_lock:
                    _check_state.update({
                        "running": False,
                        "done": meta["totalChannels"],
                        "total": meta["totalChannels"],
                        "active": meta["activeChannels"],
                        "offline": meta["offlineChannels"],
                        "elapsed": round(elapsed, 1),
                        "checkedAt": meta.get("checkedAt"),
                        "error": None,
                    })
            except Exception as exc:
                with _check_lock:
                    _check_state.update({"running": False, "error": str(exc)})

        threading.Thread(target=_worker, daemon=True).start()
        with _check_lock:
            self.send_json(202, {"ok": True, "started": True, **_check_state})

    def handle_proxy(self, query_str: str):
        qs = urllib.parse.parse_qs(query_str)
        target_url = (qs.get("url") or [""])[0]
        ref = (qs.get("ref") or [""])[0]
        ua = (qs.get("ua") or [""])[0] or DEFAULT_UA

        parsed_target = urllib.parse.urlparse(target_url)
        if parsed_target.scheme not in ("http", "https") or not parsed_target.netloc:
            self.send_json(400, {"error": "Invalid target URL"})
            return

        req_headers = {
            "User-Agent": ua,
            "Accept": "*/*",
        }
        if ref:
            req_headers["Referer"] = ref
            parsed_ref = urllib.parse.urlparse(ref)
            if parsed_ref.scheme and parsed_ref.netloc:
                req_headers["Origin"] = f"{parsed_ref.scheme}://{parsed_ref.netloc}"

        req = urllib.request.Request(target_url, headers=req_headers)
        try:
            with urllib.request.urlopen(req, timeout=15, context=SSL_CTX) as resp:
                status = resp.getcode() or 200
                final_url = resp.geturl() or target_url
                ctype = resp.headers.get("Content-Type", "application/octet-stream")
                lower_url = final_url.split("?")[0].lower()
                lower_ctype = ctype.lower()

                is_m3u8 = (
                    lower_url.endswith((".m3u8", ".m3u8s", ".m3u"))
                    or "mpegurl" in lower_ctype
                )
                is_mpd = lower_url.endswith(".mpd") or "dash+xml" in lower_ctype

                if is_m3u8:
                    raw_bytes = resp.read(4 * 1024 * 1024)
                    text = raw_bytes.decode("utf-8", errors="replace")
                    if "#EXTM3U" in text or "#EXT-X-" in text:
                        rewritten = rewrite_m3u8(text, final_url, ref, ua).encode("utf-8")
                        self.send_response(status)
                        self.send_cors_headers()
                        self.send_header("Content-Type", "application/vnd.apple.mpegurl")
                        self.send_header("Cache-Control", "no-store")
                        self.send_header("Content-Length", str(len(rewritten)))
                        self.end_headers()
                        self.wfile.write(rewritten)
                        return
                    # Not actually an m3u8 playlist; send as-is
                    self.send_response(status)
                    self.send_cors_headers()
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(raw_bytes)))
                    self.end_headers()
                    self.wfile.write(raw_bytes)
                    return

                if is_mpd:
                    raw_bytes = resp.read(2 * 1024 * 1024)
                    text = raw_bytes.decode("utf-8", errors="replace")
                    rewritten = rewrite_mpd(text, final_url, ref, ua).encode("utf-8")
                    self.send_response(status)
                    self.send_cors_headers()
                    self.send_header("Content-Type", "application/dash+xml")
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", str(len(rewritten)))
                    self.end_headers()
                    self.wfile.write(rewritten)
                    return

                # Binary / TS / AAC / MP4 streaming pass-through
                content_len = resp.headers.get("Content-Length")
                self.send_response(status)
                self.send_cors_headers()
                self.send_header("Content-Type", ctype)
                self.send_header("Cache-Control", "no-store")
                if content_len and content_len.isdigit():
                    self.send_header("Content-Length", content_len)
                    self.end_headers()
                    while True:
                        chunk = resp.read(64 * 1024)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                else:
                    # Read bounded or stream with Connection: close so client knows EOF
                    self.send_header("Connection", "close")
                    self.end_headers()
                    while True:
                        chunk = resp.read(64 * 1024)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
        except urllib.error.HTTPError as he:
            self.send_json(he.code, {"error": f"Upstream HTTP {he.code}: {he.reason}"})
        except Exception as exc:
            self.send_json(502, {"error": f"Proxy error: {exc}"})

    def handle_static(self, req_path: str):
        if req_path == "/" or req_path == "":
            rel = "index.html"
        else:
            rel = req_path.lstrip("/")

        # Prevent directory traversal
        target = (STATIC_DIR / rel).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            self.send_json(404, {"error": "File not found"})
            return

        data = target.read_bytes()
        ctype, _ = mimetypes.guess_type(str(target))
        if not ctype:
            ctype = "application/octet-stream"

        self.send_response(200)
        self.send_cors_headers()
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def main():
    port = int(os.environ.get("PORT", sys.argv[1] if len(sys.argv) > 1 else 8080))
    load_catalog_bytes()
    server = ThreadingHTTPServer(("0.0.0.0", port), IPTVHandler)
    print(f"StreamSphere IPTV server running at http://localhost:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.server_close()


if __name__ == "__main__":
    main()
