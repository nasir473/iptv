# StreamSphere IPTV

Live TV streaming web app powered by `iptv-org/iptv` (`https://iptv-org.github.io/iptv/index.m3u`) with smart categories (Indian Music, Bollywood, Hollywood, Hindi, Telugu, Tamil, Indian Regional, English, Language, Country, Region, Genre), HLS/DASH playback, and a built-in stream CORS/header proxy.

## Quick Start with Docker Compose

Start the server in the background:

```bash
docker compose up -d --build
```

Open in your browser: `http://localhost:8080`

Stop the server:

```bash
docker compose down
```

Use a custom host port:

```bash
PORT=9090 docker compose up -d
```

View logs or check status:

```bash
docker compose ps
docker compose logs -f
```

## Run on Any Other Compute (Standalone Docker Image)

The image is completely self-contained (includes `python:3.12-slim`, static UI, `hls.js`/`dash.js`, and the pre-built channel catalog, plus auto-sync support).

**Option A — Export & transfer the built image as a `.tar` file:**

```bash
# On this machine
docker save -o streamsphere-iptv.tar streamsphere-iptv:latest

# On any other Docker host
docker load -i streamsphere-iptv.tar
docker run -d --name streamsphere-iptv -p 8080:8080 --restart unless-stopped streamsphere-iptv:latest
```

**Option B — Push to a registry (Docker Hub / GHCR):**

```bash
docker tag streamsphere-iptv:latest <your-registry>/streamsphere-iptv:latest
docker push <your-registry>/streamsphere-iptv:latest

# On any other compute
docker run -d --name streamsphere-iptv -p 8080:8080 --restart unless-stopped <your-registry>/streamsphere-iptv:latest
```

## Run Without Docker

```bash
python3 server.py 8080
```
