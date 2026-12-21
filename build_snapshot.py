#!/usr/bin/env python3
"""抓取各分類即時人氣現貨商品並輸出 live-snapshot.json，供 GitHub Pages 靜態託管使用。"""

import json
import os
import time
import server

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def main():
    snapshot = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M"),
        "categories": {},
    }
    for cat in server.CATEGORY_RANK_SOURCES.keys():
        res = server.live_category_popular(cat, refresh=True)
        snapshot["categories"][cat] = res["products"]
        print(f"[Snapshot] {cat}: {len(res['products'])} products", flush=True)

    out_path = os.path.join(BASE_DIR, "live-snapshot.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(snapshot, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Saved {out_path} ({os.path.getsize(out_path):,} bytes)", flush=True)


if __name__ == "__main__":
    main()
