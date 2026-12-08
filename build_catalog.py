#!/usr/bin/env python3
"""Build an enriched, categorized channel catalog from iptv-org index.m3u and API metadata."""

import json
import os
import re
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"

SOURCES = {
    "index.m3u": "https://iptv-org.github.io/iptv/index.m3u",
    "channels.json": "https://iptv-org.github.io/api/channels.json",
    "feeds.json": "https://iptv-org.github.io/api/feeds.json",
    "countries.json": "https://iptv-org.github.io/api/countries.json",
    "languages.json": "https://iptv-org.github.io/api/languages.json",
    "categories.json": "https://iptv-org.github.io/api/categories.json",
    "regions.json": "https://iptv-org.github.io/api/regions.json",
}

PRIMARY_REGIONS = [
    ("SAS", "South Asia"),
    ("EAS", "East Asia"),
    ("SEA", "Southeast Asia"),
    ("MENA", "Middle East & North Africa"),
    ("EUR", "Europe"),
    ("NORAM", "North America"),
    ("LAC", "Latin America & Caribbean"),
    ("AFR", "Africa"),
    ("OCE", "Oceania"),
]

INDIAN_REGIONAL_LANGS = {
    "tam", "tel", "mal", "kan", "ben", "pan", "mar", "guj",
    "asm", "bho", "ori", "ory", "urd", "nep", "kok", "kas",
    "snd", "san", "mni", "lus", "sat", "hne", "aho", "mai",
}

INDIAN_MUSIC_LANGS = {"hin", "tam", "tel", "mal", "kan", "pan", "ben", "mar", "guj", "bho", "asm", "ori", "ory", "urd"}

LANG_ALIASES = {
    "Oriya (macrolanguage)": "Odia",
    "Konkani (macrolanguage)": "Konkani",
    "Panjabi": "Punjabi",
    "Nepali (macrolanguage)": "Nepali",
    "Swahili (macrolanguage)": "Swahili",
    "Malay (macrolanguage)": "Malay",
    "Persian": "Persian (Farsi)",
}


def download_sources():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    headers = {"User-Agent": "StreamSphere-IPTV/1.0"}
    for filename, url in SOURCES.items():
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=45) as resp:
            content = resp.read()
        (DATA_DIR / filename).write_bytes(content)


def parse_extinf(line: str):
    m = re.match(r"^#EXTINF:([^\s,]+)\s*(.*)$", line)
    if not m:
        return {}, line.strip()
    rest = m.group(2)
    in_quotes = False
    split_idx = -1
    for idx, ch in enumerate(rest):
        if ch == '"':
            in_quotes = not in_quotes
        elif ch == "," and not in_quotes:
            split_idx = idx
            break
    if split_idx == -1:
        attrs_str, title = "", rest.strip()
    else:
        attrs_str, title = rest[:split_idx], rest[split_idx + 1 :].strip()
    attrs = dict(re.findall(r'([a-zA-Z0-9_-]+)="([^"]*)"', attrs_str))
    return attrs, title


def clean_channel_display(raw_title: str):
    geo_blocked = "[Geo-blocked]" in raw_title
    not_247 = "[Not 24/7]" in raw_title
    res_match = re.search(r"\((\d{3,4}[pi])\)", raw_title)
    resolution = res_match.group(1) if res_match else ""
    res_num = int(re.sub(r"\D", "", resolution)) if resolution else 0

    clean = re.sub(r"\s*\[(Geo-blocked|Not 24/7)\]", "", raw_title).strip()
    return clean, resolution, res_num, geo_blocked, not_247


def compute_collections(item: dict) -> list:
    cols = []
    country = item["country"]
    cats = set(item["categories"])
    langs = set(item["langCodes"])
    name_l = item["name"].lower()
    net_l = (item.get("network") or "").lower()

    is_indian_music = (
        (country == "IN" and "music" in cats)
        or ("music" in cats and bool(langs & INDIAN_MUSIC_LANGS))
        or (
            country == "IN"
            and any(k in name_l for k in ("music", "9xm", "9x ", "jalwa", "mastiii", "zing", "mtv beats", "b4u music", "isai", "sangeet"))
        )
    )
    if is_indian_music:
        cols.append("indian-music")

    is_bollywood = (
        "bollywood" in name_l
        or "bollywood" in net_l
        or ("movies" in cats and "hin" in langs)
        or (
            country == "IN"
            and ("movies" in cats or any(k in name_l for k in ("cinema", "filmy", "talkies", "pictures", "cineplex")))
            and (bool(langs & {"hin", "pan", "bho", "mar", "urd"}) or not langs)
        )
    )
    if is_bollywood:
        cols.append("bollywood")

    is_hollywood = (
        "hollywood" in name_l
        or ("movies" in cats and "eng" in langs and country != "IN")
        or ("movies" in cats and country in {"US", "GB", "CA", "AU", "NZ", "IE"})
    )
    if is_hollywood:
        cols.append("hollywood")

    if "hin" in langs or (country == "IN" and "hindi" in name_l):
        cols.append("hindi")
    if "tel" in langs or (country == "IN" and "telugu" in name_l):
        cols.append("telugu")
    if "tam" in langs or (country == "IN" and "tamil" in name_l):
        cols.append("tamil")

    if (country == "IN" and bool(langs & INDIAN_REGIONAL_LANGS)) or bool(langs & (INDIAN_REGIONAL_LANGS - {"urd", "nep"})):
        cols.append("indian-regional")

    if "eng" in langs:
        cols.append("english")

    if country == "IN" and bool(cats & {"news", "business"}):
        cols.append("indian-news")
    if country == "IN" and bool(cats & {"entertainment", "general", "comedy", "lifestyle"}):
        cols.append("indian-entertainment")

    if "sports" in cats:
        cols.append("sports")
    if "news" in cats:
        cols.append("global-news")
    if "music" in cats:
        cols.append("global-music")
    if bool(cats & {"movies", "series", "classic"}):
        cols.append("movies-series")
    if bool(cats & {"kids", "animation", "family"}):
        cols.append("kids")
    if bool(cats & {"documentary", "science", "education"}):
        cols.append("documentary")

    return cols


def build_catalog() -> dict:
    with open(DATA_DIR / "channels.json", encoding="utf-8") as f:
        channels_map = {c["id"]: c for c in json.load(f)}
    with open(DATA_DIR / "feeds.json", encoding="utf-8") as f:
        feeds_map = {(fd["channel"], fd["id"]): fd for fd in json.load(f)}
    with open(DATA_DIR / "countries.json", encoding="utf-8") as f:
        countries_map = {c["code"]: c for c in json.load(f)}
    with open(DATA_DIR / "languages.json", encoding="utf-8") as f:
        languages_map = {
            l["code"]: LANG_ALIASES.get(l["name"], l["name"])
            for l in json.load(f)
        }
    with open(DATA_DIR / "categories.json", encoding="utf-8") as f:
        categories_map = {c["id"]: c["name"] for c in json.load(f)}
    with open(DATA_DIR / "regions.json", encoding="utf-8") as f:
        regions_raw = json.load(f)

    country_to_regions = {}
    regions_by_code = {r["code"]: r for r in regions_raw}
    for reg_code, reg_label in PRIMARY_REGIONS:
        reg = regions_by_code.get(reg_code)
        if not reg:
            continue
        for c_code in reg["countries"]:
            country_to_regions.setdefault(c_code, []).append(reg_label)

    with open(DATA_DIR / "index.m3u", encoding="utf-8", errors="replace") as f:
        lines = f.read().splitlines()

    items = []
    i = 0
    idx_counter = 1
    while i < len(lines):
        line = lines[i]
        if line.startswith("#EXTINF:"):
            attrs, raw_title = parse_extinf(line)
            referrer = attrs.get("http-referrer", "")
            user_agent = attrs.get("http-user-agent", "")
            stream_url = ""
            j = i + 1
            while j < len(lines):
                nxt = lines[j].strip()
                if nxt.startswith("#EXTVLCOPT:http-referrer="):
                    referrer = referrer or nxt.split("=", 1)[1].strip()
                elif nxt.startswith("#EXTVLCOPT:http-user-agent="):
                    user_agent = user_agent or nxt.split("=", 1)[1].strip()
                elif nxt.startswith("#EXTINF:"):
                    break
                elif nxt and not nxt.startswith("#"):
                    stream_url = nxt
                    break
                j += 1

            if stream_url:
                tvg_id = attrs.get("tvg-id", "")
                cid, fid = tvg_id.split("@", 1) if "@" in tvg_id else (tvg_id, "")
                ch = channels_map.get(cid, {})
                fd = feeds_map.get((cid, fid), {})

                country_code = ch.get("country", "")
                country_info = countries_map.get(country_code, {})
                raw_cats = ch.get("categories") or []
                if not raw_cats and attrs.get("group-title"):
                    raw_cats = [g.strip().lower() for g in attrs["group-title"].split(";") if g.strip()]
                cat_names = [categories_map.get(c, c.title()) for c in raw_cats]

                lang_codes = fd.get("languages") or []
                lang_names = [languages_map.get(lc, lc.upper()) for lc in lang_codes if lc != "und"]

                clean_name, resolution, res_num, geo_blocked, not_247 = clean_channel_display(raw_title)
                ext = stream_url.split("?")[0].rsplit(".", 1)[-1].lower() if "." in stream_url.split("?")[0].rsplit("/", 1)[-1] else ""

                item = {
                    "id": idx_counter,
                    "tvgId": tvg_id,
                    "name": clean_name or ch.get("name") or "Unknown Channel",
                    "logo": attrs.get("tvg-logo", ""),
                    "url": stream_url,
                    "streamType": "dash" if ext == "mpd" else ("hls" if ext in ("m3u8", "m3u8s") else "stream"),
                    "country": country_code,
                    "countryName": country_info.get("name", country_code or "International"),
                    "flag": country_info.get("flag", "🌐"),
                    "regions": country_to_regions.get(country_code, ["Other"]),
                    "categories": raw_cats,
                    "categoryNames": cat_names or ["General"],
                    "langCodes": lang_codes,
                    "languages": lang_names or ["Other"],
                    "network": ch.get("network") or "",
                    "resolution": resolution,
                    "resNum": res_num,
                    "geoBlocked": geo_blocked,
                    "not247": not_247,
                    "referrer": referrer,
                    "userAgent": user_agent,
                }
                item["collections"] = compute_collections(item)
                items.append(item)
                idx_counter += 1
            i = j + 1 if stream_url else i + 1
        else:
            i += 1

    # Build facet summaries
    col_defs = [
        {"id": "indian-music", "name": "Indian Music", "icon": "🎵", "group": "featured"},
        {"id": "bollywood", "name": "Bollywood", "icon": "🎬", "group": "featured"},
        {"id": "hollywood", "name": "Hollywood", "icon": "🎥", "group": "featured"},
        {"id": "hindi", "name": "Hindi", "icon": "🇮🇳", "group": "indian"},
        {"id": "telugu", "name": "Telugu", "icon": "🗣️", "group": "indian"},
        {"id": "tamil", "name": "Tamil", "icon": "🗣️", "group": "indian"},
        {"id": "indian-regional", "name": "Indian Regional", "icon": "🌏", "group": "indian"},
        {"id": "indian-news", "name": "Indian News", "icon": "📰", "group": "indian"},
        {"id": "indian-entertainment", "name": "Indian Entertainment", "icon": "📺", "group": "indian"},
        {"id": "english", "name": "English", "icon": "🇬🇧", "group": "global"},
        {"id": "movies-series", "name": "Movies & Series", "icon": "🍿", "group": "global"},
        {"id": "sports", "name": "Live Sports", "icon": "⚽", "group": "global"},
        {"id": "global-news", "name": "Global News", "icon": "🌍", "group": "global"},
        {"id": "global-music", "name": "Global Music", "icon": "🎧", "group": "global"},
        {"id": "kids", "name": "Kids & Family", "icon": "🧸", "group": "global"},
        {"id": "documentary", "name": "Docs & Science", "icon": "🔭", "group": "global"},
    ]

    col_counts = {}
    lang_counts = {}
    country_counts = {}
    region_counts = {}
    cat_counts = {}

    for it in items:
        for c in it["collections"]:
            col_counts[c] = col_counts.get(c, 0) + 1
        for l in it["languages"]:
            lang_counts[l] = lang_counts.get(l, 0) + 1
        c_key = it["countryName"]
        if c_key not in country_counts:
            country_counts[c_key] = {"name": c_key, "code": it["country"], "flag": it["flag"], "count": 0}
        country_counts[c_key]["count"] += 1
        for r in it["regions"]:
            region_counts[r] = region_counts.get(r, 0) + 1
        for cat in it["categoryNames"]:
            cat_counts[cat] = cat_counts.get(cat, 0) + 1

    for cd in col_defs:
        cd["count"] = col_counts.get(cd["id"], 0)

    catalog = {
        "meta": {
            "totalChannels": len(items),
            "sourceUrl": SOURCES["index.m3u"],
        },
        "collections": col_defs,
        "languages": [
            {"name": k, "count": v}
            for k, v in sorted(lang_counts.items(), key=lambda x: (-x[1], x[0]))
        ],
        "countries": sorted(country_counts.values(), key=lambda x: (-x["count"], x["name"])),
        "regions": [
            {"name": k, "count": v}
            for k, v in sorted(region_counts.items(), key=lambda x: (-x[1], x[0]))
        ],
        "categories": [
            {"name": k, "count": v}
            for k, v in sorted(cat_counts.items(), key=lambda x: (-x[1], x[0]))
        ],
        "channels": items,
    }

    out_path = DATA_DIR / "catalog.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))
    return catalog


if __name__ == "__main__":
    import sys
    if "--download" in sys.argv:
        download_sources()
    cat = build_catalog()
    print(f"Built catalog with {cat['meta']['totalChannels']} channels.")
    for cd in cat["collections"]:
        print(f"  {cd['icon']} {cd['name']}: {cd['count']}")
