#!/usr/bin/env python3
"""One-time / on-demand parallel health checker for all channels in data/catalog.json."""

import json
import ssl
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

CATALOG_PATH = Path(__file__).resolve().parent / "data" / "catalog.json"

DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE


def check_one(ch: dict) -> tuple[int, str, str, str | None]:
    url = ch["url"]
    if not url.startswith(("http://", "https://")):
        return ch["id"], "offline", "Unsupported protocol", None

    headers = {
        "User-Agent": ch.get("userAgent") or DEFAULT_UA,
        "Accept": "*/*",
        "Range": "bytes=0-2047",
    }
    if ch.get("referrer"):
        headers["Referer"] = ch["referrer"]

    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=6, context=SSL_CTX) as resp:
            code = resp.getcode() or 200
            ctype = (resp.headers.get("Content-Type") or "").lower()
            sample_bytes = resp.read(2048)
            sample_text = sample_bytes.decode("utf-8", errors="ignore").lstrip()

            if "#EXTM3U" in sample_text or "#EXT-X-" in sample_text:
                return ch["id"], "active", "Live", "hls"
            if "<MPD" in sample_text or "dash+xml" in ctype:
                return ch["id"], "active", "Live", "dash"

            # Reject HTML error/parking pages returned with HTTP 200
            if "text/html" in ctype or sample_text.lower().startswith(("<!doctype", "<html")):
                return ch["id"], "offline", "Invalid stream (HTML)", None

            if any(
                k in ctype
                for k in ("mpegurl", "video/", "audio/", "octet-stream", "mp2t", "mp4")
            ):
                return ch["id"], "active", "Live", None

            if 200 <= code < 300 and len(sample_bytes) > 0:
                return ch["id"], "active", "Live", None
            return ch["id"], "offline", f"HTTP {code}", None

    except urllib.error.HTTPError as he:
        if he.code in (401, 403):
            return ch["id"], "offline", f"Blocked ({he.code})", None
        return ch["id"], "offline", f"HTTP {he.code}", None
    except TimeoutError:
        return ch["id"], "offline", "Timeout", None
    except Exception as exc:
        name = type(exc).__name__
        if "timeout" in str(exc).lower():
            return ch["id"], "offline", "Timeout", None
        return ch["id"], "offline", name, None


def main():
    start = time.time()
    with open(CATALOG_PATH, encoding="utf-8") as f:
        catalog = json.load(f)

    channels = catalog["channels"]
    by_id = {ch["id"]: ch for ch in channels}
    total = len(channels)
    print(f"Checking {total} channels with 100 workers...", flush=True)

    counts = Counter()
    reasons = Counter()
    done = 0

    with ThreadPoolExecutor(max_workers=100) as pool:
        futures = [pool.submit(check_one, ch) for ch in channels]
        for fut in as_completed(futures):
            cid, status, reason, detected_type = fut.result()
            ch = by_id[cid]
            # Respect explicit [Geo-blocked] tag if it failed or mark reason
            if ch.get("geoBlocked") and status == "offline":
                reason = "Geo-blocked"
            ch["status"] = status
            ch["statusReason"] = reason
            if detected_type and ch.get("streamType") == "stream":
                ch["streamType"] = detected_type
            counts[status] += 1
            reasons[reason] += 1
            done += 1
            if done % 1500 == 0 or done == total:
                elapsed = time.time() - start
                print(
                    f"  Progress: {done}/{total} ({elapsed:.1f}s) -> "
                    f"active={counts['active']}, offline={counts['offline']}",
                    flush=True,
                )

    checked_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    catalog["meta"]["checkedAt"] = checked_at
    catalog["meta"]["activeChannels"] = counts["active"]
    catalog["meta"]["offlineChannels"] = counts["offline"]

    with open(CATALOG_PATH, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))

    elapsed = time.time() - start
    print(f"Done in {elapsed:.1f}s: active={counts['active']}, offline={counts['offline']}")
    print("Top reasons:", reasons.most_common(12))


if __name__ == "__main__":
    main()
