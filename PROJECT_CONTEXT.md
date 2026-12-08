# StreamSphere IPTV — Complete Project Context & Architecture

> **Purpose of this document**: Complete technical reference for the StreamSphere IPTV project so anyone (or any AI assistant) revisiting this repository later has full context on every file, design decision, data pipeline, API endpoint, UI behavior, and deployment setup.

---

## 1. Project Overview

**StreamSphere IPTV** is a self-hosted, zero-Node.js live TV web application built on top of the `iptv-org/iptv` playlist (`https://iptv-org.github.io/iptv/index.m3u`) and `iptv-org/api` metadata.

It ingests **11,458 live TV channels**, enriches them with language, country, region, and genre metadata, organizes them into **16 curated collections** (including *Indian Music*, *Bollywood*, *Hollywood*, *Hindi*, *Telugu*, *Tamil*, *Indian Regional*, *Indian News*, *Indian Entertainment*, *English*, *Live Sports*, etc.), checks stream availability, and provides an aesthetic browser-based player with an automatic CORS/header proxy.

**Runtime stack**:
- **Backend**: Python 3.12 standard library only (`http.server.ThreadingHTTPServer`, `urllib`, `gzip`, `json`, `ssl`, `concurrent.futures`). Zero third-party Python pip dependencies.
- **Frontend**: Vanilla HTML5, CSS3, ES6 JavaScript (`static/`) + locally vendored `hls.js` (`v1.5.18`) and `dash.js` (`v4.7.4`).
- **Containerization**: Docker (`python:3.12-slim`) + Docker Compose with a persistent named volume for `/app/data`.

---

## 2. File & Directory Inventory

| Path | Role & Responsibility |
| :--- | :--- |
| `build_catalog.py` | Downloads `index.m3u` and `iptv-org/api` JSONs (`download_sources()`), parses M3U entries (`parse_extinf()`, `clean_channel_display()`), joins channel/feed/country/language/region metadata, assigns curated collections (`compute_collections()`), and writes `data/catalog.json`. |
| `check_streams.py` | Parallel 100-worker stream health checker (`check_one()`) that probes every channel in `data/catalog.json`, classifies `"active"` vs `"offline"` with `statusReason`, upgrades extensionless HLS/MPD `streamType` values, and updates `meta.checkedAt` / `activeChannels` / `offlineChannels`. |
| `server.py` | Multi-threaded HTTP server (`ThreadingHTTPServer` / `IPTVHandler`) serving static UI files, gzip-cached `/api/catalog`, `/api/health`, `POST /api/refresh`, and the `/api/proxy` CORS/header/playlist-rewriting stream proxy. |
| `static/index.html` | App shell: sticky topbar (search, `Active Only`, `HD+`, `Clean Only`, grid/list toggle, theme toggle, `Sync M3U`), collapsible facet sidebar, quick category pills, theater video player + "Up Next & Similar" rail, toolbar custom filter dropdowns, and channel grid/list. |
| `static/styles.css` | Light-first theme (`[data-theme="light"]` default, `[data-theme="dark"]` toggleable), dark-slate logo badges (`--bg-logo-box`) for logo contrast in light mode, two-row player meta bar, equal-height related rail, `.cselect` popover dropdown styles, and `.channel-card.unavailable` grayed-out styling. |
| `static/app.js` | Client state, instant search indexing (`_search`), custom searchable dropdown component (`createFilterDropdown()`), paginated/infinite-scroll rendering (`PAGE_SIZE = 60`), `Hls.js` / `dash.js` / native `<video>` playback with auto-proxy fallback, and `localStorage` persistence. |
| `static/vendor/hls.min.js` | Locally bundled `hls.js` v1.5.18 (no runtime CDN dependency). |
| `static/vendor/dash.all.min.js` | Locally bundled `dash.js` v4.7.4 (no runtime CDN dependency). |
| `data/catalog.json` | Compiled, enriched channel catalog (~6.8 MB raw, ~825 KB gzipped) consumed by `server.py` and the UI. |
| `data/*.json` & `data/*.m3u` | Cached raw feeds from `iptv-org` (`index.m3u`, `channels.json`, `feeds.json`, `countries.json`, `languages.json`, `categories.json`, `regions.json`, `index.country.m3u`, `index.language.m3u`). |
| `iptv-repo/` | Shallow clone of `https://github.com/iptv-org/iptv` for reference; excluded from the Docker image via `.dockerignore`. |
| `Dockerfile` | Builds the self-contained `streamsphere-iptv:latest` image on `python:3.12-slim` as non-root `appuser`, bundling `build_catalog.py`, `check_streams.py`, `server.py`, `static/`, and `data/catalog.json` with a `/api/health` `HEALTHCHECK`. |
| `docker-compose.yml` | Runs service `streamsphere` (`streamsphere-iptv:latest`) on `${PORT:-8080}:8080` with named volume `iptv_data:/app/data` and `restart: unless-stopped`. |
| `.dockerignore` | Excludes `.git`, `iptv-repo`, caches, and raw `data/*` except `data/catalog.json` (keeping build context ~7 MB and image content ~46 MB). |
| `README.md` | Quick-start commands for Docker Compose, standalone Docker export/run, and native Python execution. |
| `PROJECT_CONTEXT.md` | This architecture and context reference file. |

---

## 3. High-Level Architecture

```text
+-----------------------+        +------------------------------------------+
|   iptv-org Upstream   |        |          Docker / Python Backend         |
|  - index.m3u          | -----> | build_catalog.py  --> data/catalog.json  |
|  - api/*.json         |  sync  | check_streams.py  --> status/streamType  |
+-----------------------+        +--------------------+---------------------+
                                                      |
                                                      v (in-memory gzip cache)
+-----------------------+        +------------------------------------------+
|     Browser Client    | <----> | server.py (ThreadingHTTPServer :8080)    |
|  - static/index.html  |  HTTP  |  GET  /            -> static files       |
|  - static/styles.css  |        |  GET  /api/catalog -> gzip catalog.json  |
|  - static/app.js      |        |  GET  /api/health  -> {"status":"ok"}    |
|  - hls.js / dash.js   |        |  POST /api/refresh -> re-sync M3U        |
+-----------+-----------+        |  GET  /api/proxy   -> CORS/header proxy  |
            |                    +--------------------+---------------------+
            | (1) Direct stream (default)             |
            +---------------------------------------> | (2) Proxy fallback
                                                      v
                                         +--------------------------+
                                         | Live Broadcaster CDNs    |
                                         | (.m3u8 / .mpd / .ts)     |
                                         +--------------------------+
```

---

## 4. Data Pipeline & Categorization (`build_catalog.py`)

### Quote-Aware M3U Parsing
Standard comma splitting (`line.split(',', 1)`) breaks on `iptv-org` entries because `http-user-agent="..."` frequently contains commas inside quotes (e.g., `(KHTML, like Gecko)`). `parse_extinf()` scans character-by-character tracking quote state (`in_quotes`) to split attributes from the channel title cleanly, and also extracts `#EXTVLCOPT:http-referrer=` and `#EXTVLCOPT:http-user-agent=` lines.

### Metadata Enrichment
Each `#EXTINF` entry's `tvg-id` has the format `<ChannelId>@<FeedId>`:
- `ChannelId` joins against `data/channels.json` -> `country`, `categories`, `network`.
- `(ChannelId, FeedId)` joins against `data/feeds.json` -> `languages` (ISO 639-3 codes mapped via `languages.json` + `LANG_ALIASES` such as `Panjabi -> Punjabi`, `Oriya (macrolanguage) -> Odia`).
- `country` joins against `data/countries.json` (name + flag emoji) and `data/regions.json` (mapped into `PRIMARY_REGIONS`: South Asia, East Asia, Southeast Asia, Middle East & North Africa, Europe, North America, Latin America & Caribbean, Africa, Oceania).
- `clean_channel_display()` extracts resolution (`1080p`, `720p`, etc.), numeric `resNum`, `[Geo-blocked]`, and `[Not 24/7]` flags.

### Curated Collections (`compute_collections()`)
Currently yields **16 curated collections** across **11,458 channels**, **213 languages**, **181 countries**, **10 regions**, and **30 categories**:
- **Indian & Spotlight**: `Indian Music` (64), `Bollywood` (48), `Hollywood` (301), `Hindi` (338), `Telugu` (69), `Tamil` (110), `Indian Regional` (562), `Indian News` (309), `Indian Entertainment` (207).
- **Global & Genres**: `English` (2,945), `Movies & Series` (1,201), `Live Sports` (515), `Global News` (1,074), `Global Music` (778), `Kids & Family` (607), `Docs & Science` (462).

---

## 5. Backend Server & Stream Proxy (`server.py`)

- **Auto-bootstrap (`load_catalog_bytes()`)**: On first request or startup, reads `data/catalog.json` and caches both raw and gzip-compressed bytes in memory. If `data/catalog.json` is missing (e.g., fresh empty volume), it automatically downloads `iptv-org` sources if needed and runs `build_catalog.build_catalog()`.
- **Endpoints**:
  - `GET /` & `GET /<asset>`: Serves `static/` with path-traversal protection and `Cache-Control: no-cache`.
  - `GET /api/catalog`: Returns `catalog.json` (gzip-compressed when `Accept-Encoding: gzip` is sent).
  - `GET /api/health` / `HEAD /api/health`: Returns `200 {"status": "ok"}`.
  - `POST /api/refresh`: Re-downloads latest `index.m3u` + API JSONs, rebuilds `catalog.json`, invalidates the in-memory cache, and returns the updated channel count.
  - `GET /api/proxy?url=...&ref=...&ua=...`:
    - Validates `http://` / `https://` scheme.
    - Uses a permissive SSL context (`CERT_NONE`) for legacy broadcaster certs and forwards `Referer`, `Origin`, and `User-Agent`.
    - For `.m3u8` / `mpegurl` responses, rewrites all segment URIs, variant playlist URIs, and `#EXT-X-KEY` / `#EXT-X-MAP` / `#EXT-X-MEDIA` `URI="..."` attributes via `rewrite_m3u8()` so every subsequent request also routes through `/api/proxy` with `Access-Control-Allow-Origin: *`.
    - For `.mpd` responses, rewrites relative `<BaseURL>` tags via `rewrite_mpd()`.
    - For binary media segments (`.ts`, `.m4s`, `.aac`, `.mp4`), streams 64 KB chunks through directly.

---

## 6. Stream Health Check (`check_streams.py`)

- Runs 100 concurrent threads (`ThreadPoolExecutor(max_workers=100)`) with a 6-second timeout using `GET` + `Range: bytes=0-2047` (important because CDNs like Samsung TV Plus / `jmp2.uk` redirects return `404` to `HEAD` requests while succeeding on `GET`).
- Rejects HTML error/parking pages returned with HTTP 200 (`Invalid stream (HTML)`).
- Upgrades `streamType` from `"stream"` to `"hls"` or `"dash"` when `#EXTM3U` or `<MPD` is detected in the response body.
- Latest snapshot (`2026-12-08T08:49:19Z`): **8,454 active**, **3,004 offline** out of **11,458 total**.

---

## 7. Frontend Design & Key Fixes (`static/`)

### Playback Routing (`startMediaSource()` in `static/app.js`)
- **Route Mode (`proxyMode`)**: `auto` (default), `proxy`, or `direct` (persisted in `localStorage`).
  - In `auto` mode: uses `/api/proxy` immediately if the channel specifies `referrer` or `userAgent`; otherwise tries direct playback first and automatically retries once via `/api/proxy` on fatal network/CORS error.
- **Extensionless HLS support**: Streams without a `.m3u8` extension (like `https://jmp2.uk/stvp-...` or `.php` endpoints) are routed through `Hls.js` unless the URL ends in a raw binary extension (`.ts`, `.mp4`, `.flv`, `.aac`, `.mp3`). If `Hls.js` encounters `MANIFEST_PARSING_ERROR` on a `streamType === "stream"` item, it falls back to native `<video>`.
- **External player support**: **Copy** copies the raw stream URL; **VLC** generates and downloads a single-channel `.m3u` file.

### UI & Layout Decisions
- **Light Theme Default + Dark Mode Toggle**: Uses CSS variables under `[data-theme="light"]` and `[data-theme="dark"]` (`streamsphere_theme_v1` in `localStorage`). Channel logo tiles (`.card-logo-box`, `.np-logo`, `.rel-logo`) always keep a dark-slate background (`linear-gradient(145deg, #253044, #161e2e)`) + subtle light drop-shadow so white/transparent broadcaster logos stay legible in Light Mode.
- **Custom Searchable Popover Dropdowns (`createFilterDropdown()`)**: Replaced native `<select>` elements in `.toolbar-filters` because tall native `<select>` popups positioned below an open video player in Chromium/Linux spawn over the click cursor and auto-select random items on `mouseup`. Custom `.cselect-menu` popovers use viewport-aware fixed positioning, inline search, and display all 213 languages, 181 countries, 10 regions, and 30 categories consistently.
- **Two-Row Player Meta Bar & Equal-Height Related Rail**: `.player-meta-bar` stacks `.now-playing-info` on Row 1 and `.player-controls-row` on Row 2 so long channel names/tags never get crushed into vertical strips by control buttons. `.related-rail` uses `min-height: 100%; height: 0;` on desktop (`> 1080px`) to match `.video-stage` height cleanly.
- **Unavailable Channel Styling**: Channels with `status === "offline"` render with `.channel-card.unavailable` (`opacity: 0.48`, grayscale logo, muted status reason badge) and sort after active channels in `featured` and `hd` sorts. Topbar **Active Only** chip hides offline channels on demand.

### Browser `localStorage` Keys
- `streamsphere_favorites_v1`: JSON array of favorite channel IDs.
- `streamsphere_recent_v1`: JSON array of up to 40 recently watched channel IDs.
- `streamsphere_proxy_mode_v1`: `"auto" | "proxy" | "direct"`.
- `streamsphere_theme_v1`: `"light" | "dark"`.

---

## 8. Docker & Deployment Notes

### Local Docker Compose
```bash
# Start / rebuild
docker compose up -d --build

# Stop
docker compose down

# Rebuild AND replace persisted catalog volume after re-running check_streams.py
docker compose down -v && docker compose up -d --build
```
> **Important Docker volume note**: Because `docker-compose.yml` mounts named volume `iptv_data:/app/data`, Docker only seeds that volume from the image on initial creation. Whenever `data/catalog.json` is regenerated locally and baked into a new image, use `docker compose down -v` (or copy `catalog.json` into the volume) so the container doesn't keep serving the older `catalog.json` from `iptv_data`.

### Running on Another Compute (Portable Image)
- **x86_64 host**: Export with `docker save -o streamsphere-iptv.tar streamsphere-iptv:latest`, transfer, then `docker load -i streamsphere-iptv.tar` and `docker run -d -p 8080:8080 --restart unless-stopped streamsphere-iptv:latest`.
- **Apple Silicon Mac mini (`arm64`)**: Copy the repo folder and run `docker compose up -d --build` natively on the Mac mini (or build multi-arch via `docker buildx`). Pair with **Tailscale** (`$0/mo`) for private remote access from anywhere using your residential IP.
- **AWS**: **Amazon Lightsail (`$5/mo` Nano)** is the most cost-effective 24/7 option because it bundles a public IPv4 address and **1 TB/month** egress transfer (protect behind Tailscale or Caddy HTTPS + Basic Auth so `/api/proxy` is not exposed publicly).

---

## 9. Maintenance Workflows

- **Refresh playlist from `iptv-org` + re-check stream health**:
  ```bash
  python3 build_catalog.py --download
  python3 check_streams.py
  docker compose down -v && docker compose up -d --build
  ```
- **Run without Docker**:
  ```bash
  python3 server.py 8080
  ```
