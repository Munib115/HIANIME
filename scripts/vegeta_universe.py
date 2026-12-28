"""Vegeta Universe Crawler — teach Vegeta every anime listed on AniList.

AniList caps any single query at 5000 results (100 pages x 50), so the full
catalog is sliced into windows that each stay under the cap:
  * one window per start year (1900..next year)
  * extra windows for undated titles (by status / format)
Every window is paged to the end, converted with the same entry builder the
deep trainer uses, and merged into vegeta_mal_knowledge.json.gz (keyed by
AniList id).  Incremental mode only walks the most recently updated titles
plus airing / not-yet-released ones.

Usage:
  python scripts/vegeta_universe.py --full
  python scripts/vegeta_universe.py --incremental [--days 3]
"""
from __future__ import annotations

import argparse
import datetime as dt
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import train_vegeta_deep as D  # noqa: E402  (reuses AniList client + entry builder)

PAGE_SIZE = 50
MAX_DEPTH_PAGES = 100  # AniList: 5000 entries max per query

FIELDS = """
      id
      idMal
      updatedAt
      isAdult
      countryOfOrigin
      title { romaji english native }
      synonyms
      format
      status
      episodes
      season
      seasonYear
      averageScore
      popularity
      startDate { year month day }
      nextAiringEpisode { episode airingAt }
      trailer { id site }
      description(asHtml: false)
      genres
      studios(isMain: true) { nodes { name } }
      tags { name rank isMediaSpoiler }
      relations {
        edges {
          relationType(version: 2)
          node { id type format status season seasonYear title { english romaji } }
        }
      }
      characters(sort: [ROLE, FAVOURITES_DESC], perPage: 8) {
        edges {
          role
          node { id name { full native alternative } }
          voiceActors(language: JAPANESE, sort: [FAVOURITES_DESC]) { name { full } }
        }
      }
"""

WINDOW_QUERY = """
query ($page: Int, $sort: [MediaSort], $status: MediaStatus, $format: MediaFormat,
       $after: FuzzyDateInt, $before: FuzzyDateInt) {
  Page(page: $page, perPage: %d) {
    pageInfo { hasNextPage currentPage }
    media(type: ANIME, sort: $sort, status: $status, format: $format,
          startDate_greater: $after, startDate_lesser: $before) {%s}
  }
}
""" % (PAGE_SIZE, FIELDS)

FORMATS = ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA", "MUSIC"]
STATUSES = ["FINISHED", "RELEASING", "NOT_YET_RELEASED", "CANCELLED", "HIATUS"]


def to_entry(m: dict) -> dict:
    entry, _cids = D.build_mal_entry(m)
    pop = int(m.get("popularity") or 0)
    entry["pop"] = pop
    if m.get("countryOfOrigin"):
        entry["ct"] = m["countryOfOrigin"]
    if m.get("isAdult"):
        entry["ad"] = 1
    if m.get("genres"):
        entry["gn"] = [g for g in m["genres"] if g][:6]
    if pop < 300 and entry.get("ds"):  # keep the long tail compact
        entry["ds"] = D.clean_text(entry["ds"], max_len=420)
    entry["upd"] = int(m.get("updatedAt") or 0)
    return entry


def walk(label: str, variables: dict, sink: dict, query: str = WINDOW_QUERY) -> int:
    """Page one query window to the end, writing into sink. Returns #items seen."""
    seen = 0
    for page in range(1, MAX_DEPTH_PAGES + 1):
        res = D.post_anilist(query, {**variables, "page": page})
        pg = ((res or {}).get("data") or {}).get("Page")
        if not pg:
            print(f"  [{label}] page {page}: no data, stopping window", flush=True)
            break
        for m in pg.get("media") or []:
            sink[str(m["id"])] = to_entry(m)
            seen += 1
        if not (pg.get("pageInfo") or {}).get("hasNextPage"):
            break
        time.sleep(0.9)
    if seen >= PAGE_SIZE * MAX_DEPTH_PAGES - 10:
        print(f"  [WARN] window {label} hit the 5000 cap; results may be truncated", flush=True)
    return seen


def crawl_full(knowledge: dict) -> dict:
    this_year = dt.date.today().year
    found: dict = {}
    # 1) one window per start year
    for y in range(1900, this_year + 3):
        n = walk(f"year {y}", {"sort": ["ID"], "after": y * 10000, "before": (y + 1) * 10000}, found)
        if n:
            print(f"[year {y}] {n} titles (universe so far {len(found)})", flush=True)
        if len(found) and len(found) % 2000 < n:
            _checkpoint(knowledge, found)
    # 2) undated / odd titles: slice by status x format with no date filter
    for st in STATUSES:
        for fmt in FORMATS:
            n = walk(f"{st}/{fmt}", {"sort": ["ID"], "status": st, "format": fmt}, found)
            if n:
                print(f"[{st}/{fmt}] {n} titles (universe so far {len(found)})", flush=True)
    return found


def crawl_incremental(days: int, knowledge: dict) -> dict:
    """Newest changes + live-state refresh (airing / upcoming)."""
    cutoff = int(time.time()) - days * 86400
    found: dict = {}
    for page in range(1, MAX_DEPTH_PAGES + 1):
        res = D.post_anilist(WINDOW_QUERY, {"page": page, "sort": ["UPDATED_AT_DESC"]})
        pg = ((res or {}).get("data") or {}).get("Page")
        media = (pg or {}).get("media") or []
        if not media:
            break
        stop = False
        for m in media:
            if int(m.get("updatedAt") or 0) < cutoff:
                stop = True
                continue
            found[str(m["id"])] = to_entry(m)
        print(f"  [recent] page {page}: kept {len(found)}", flush=True)
        if stop or not (pg.get("pageInfo") or {}).get("hasNextPage"):
            break
        time.sleep(0.9)
    for st in ("RELEASING", "NOT_YET_RELEASED"):
        n = walk(f"live {st}", {"sort": ["POPULARITY_DESC"], "status": st}, found)
        print(f"[live {st}] refreshed {n}", flush=True)
    return found


def _checkpoint(knowledge: dict, found: dict) -> None:
    merged = dict(knowledge)
    merged.update(found)
    D.write_gz_json("vegeta_mal_knowledge.json.gz", merged)
    print(f"  [checkpoint] saved {len(merged)} entries", flush=True)


def merge(knowledge: dict, found: dict) -> tuple[dict, list[str], int]:
    """Merge crawl results; return (merged, new_ids, updated_count)."""
    new_ids = [k for k in found if k not in knowledge or not (knowledge[k].get("en") or knowledge[k].get("ro"))]
    updated = sum(1 for k in found if k in knowledge and knowledge[k] != found[k])
    merged = dict(knowledge)
    merged.update(found)
    return merged, new_ids, updated


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true")
    ap.add_argument("--incremental", action="store_true")
    ap.add_argument("--days", type=int, default=3)
    a = ap.parse_args()
    if not (a.full or a.incremental):
        ap.error("choose --full or --incremental")

    knowledge = D.load_gz_json("vegeta_mal_knowledge.json.gz", {})
    before = len(knowledge)
    found = crawl_full(knowledge) if a.full else crawl_incremental(a.days, knowledge)
    merged, new_ids, updated = merge(knowledge, found)
    if len(merged) < before:
        print("Refusing to write: merged knowledge would shrink", file=sys.stderr)
        return 2
    sz = D.write_gz_json("vegeta_mal_knowledge.json.gz", merged)
    print(f"Universe: {before} -> {len(merged)} entries (+{len(new_ids)} new, {updated} updated, {sz/1024:.0f} KB)", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
