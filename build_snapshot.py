#!/usr/bin/env python3
"""抓取各分類即時人氣現貨商品並輸出 live-snapshot.json，供 GitHub Pages 離線降級使用。
優先從 Cloudflare Workers v5.1 API 拉取（含 5 大平台、productKey 與歷史價格），失敗時降級至本機 server.py。
"""

import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timezone, timedelta
import server

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CLOUD_API_BASE = os.environ.get("PRICERADAR_API_BASE", "https://priceradar-api.iamlee1021.workers.dev").rstrip("/")
TAIPEI_TZ = timezone(timedelta(hours=8))

HEADERS = {
    "User-Agent": "PriceRadar-Snapshot-Builder/5.1",
    "Accept": "application/json",
}


def fetch_from_worker(cat: str):
    url = f"{CLOUD_API_BASE}/api/category?name={urllib.parse.quote(cat)}"
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=20.0) as resp:
        if resp.status != 200:
            raise RuntimeError(f"HTTP {resp.status}")
        data = json.loads(resp.read().decode("utf-8"))
        prods = data.get("products")
        if isinstance(prods, list) and len(prods) > 0:
            return prods
        raise RuntimeError("Empty products from Worker API")


def main():
    now_tpe = datetime.now(TAIPEI_TZ).strftime("%Y-%m-%d %H:%M")
    snapshot = {
        "generatedAt": now_tpe,
        "source": "worker-v5.1",
        "categories": {},
    }
    used_fallback = False

    for cat in server.CATEGORY_RANK_SOURCES.keys():
        try:
            prods = fetch_from_worker(cat)
            snapshot["categories"][cat] = prods
            print(f"[Snapshot/Worker] {cat}: {len(prods)} products", flush=True)
        except Exception as e:
            used_fallback = True
            res = server.live_category_popular(cat, refresh=True)
            snapshot["categories"][cat] = res["products"]
            print(f"[Snapshot/Fallback] {cat}: {len(res['products'])} products ({e})", flush=True)

    if used_fallback:
        snapshot["source"] = "mixed-fallback"

    out_path = os.path.join(BASE_DIR, "live-snapshot.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(snapshot, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {out_path} ({os.path.getsize(out_path):,} bytes)", flush=True)


if __name__ == "__main__":
    main()
