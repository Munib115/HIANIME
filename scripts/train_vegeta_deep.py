"""Deep Vegeta AI Trainer — Full Catalog MAL/AniList + New & Upcoming 2026/2027 + Character Lore & Seiyuu.

Outputs (mirrored to api/, anime_app/web/api/, and anime_app/server/):
  1. vegeta_mal_knowledge.json.gz       — Enriched metadata for ALL AniList IDs across Server 1, 2 & 3
                                          (plus refreshed status/score/ep/nextAiring/relations/trailer for 2025-2027).
  2. vegeta_upcoming_knowledge.json.gz  — Dedicated curated DB of Currently Airing (2026-2027),
                                          New 2026 Releases, and Top Upcoming/Announced (2027-2028+) anime.
  3. vegeta_char_lore.json.gz           — Cleaned bios + newly added breakout characters & Japanese seiyuu
                                          from 2025-2027 airing/new/upcoming anime.

Uses deterministic gzip (mtime=0) so unchanged payloads stay clean in Git.
"""

from __future__ import annotations

import datetime as dt
import gzip
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HIANIME_DB = os.path.join(ROOT, "hianime.db")
MUNIB_DB = os.path.join(ROOT, "munib_server.db")
HASEEB_DB = os.path.join(ROOT, "haseeb_server.db")

MIRROR_DIRS = [
    os.path.join(ROOT, "api"),
    os.path.join(ROOT, "anime_app", "web", "api"),
    os.path.join(ROOT, "anime_app", "server"),
]

ANILIST_URL = "https://graphql.anilist.co"

# ─── GraphQL Queries ──────────────────────────────────────────────────

BATCH_MEDIA_QUERY = """
query ($ids: [Int], $page: Int) {
  Page(page: $page, perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id
      idMal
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
          node {
            id
            type
            format
            status
            season
            seasonYear
            title { english romaji }
          }
        }
      }
      characters(sort: [ROLE, FAVOURITES_DESC], perPage: 8) {
        edges {
          role
          node {
            id
            name { full native alternative }
          }
          voiceActors(language: JAPANESE, sort: [FAVOURITES_DESC]) {
            name { full }
          }
        }
      }
    }
  }
}
"""

SEASON_DISCOVERY_QUERY = """
query ($page: Int, $perPage: Int, $status: MediaStatus, $sort: [MediaSort], $seasonYear: Int, $season: MediaSeason) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage currentPage }
    media(type: ANIME, status: $status, sort: $sort, seasonYear: $seasonYear, season: $season, isAdult: false) {
      id
      idMal
      title { romaji english native }
      synonyms
      format
      status
      episodes
      duration
      season
      seasonYear
      averageScore
      popularity
      favourites
      startDate { year month day }
      nextAiringEpisode { episode airingAt }
      trailer { id site }
      coverImage { large extraLarge }
      bannerImage
      description(asHtml: false)
      genres
      studios(isMain: true) { nodes { name } }
      tags { name rank isMediaSpoiler }
      relations {
        edges {
          relationType(version: 2)
          node {
            id
            type
            format
            status
            season
            seasonYear
            title { english romaji }
          }
        }
      }
      characters(sort: [ROLE, FAVOURITES_DESC], perPage: 6) {
        edges {
          role
          node {
            id
            name { full native alternative }
          }
          voiceActors(language: JAPANESE, sort: [FAVOURITES_DESC]) {
            name { full }
          }
        }
      }
    }
  }
}
"""

CHAR_BATCH_QUERY = """
query ($ids: [Int]) {
  Page(page: 1, perPage: 50) {
    characters(id_in: $ids) {
      id
      name { full native alternative }
      gender
      age
      bloodType
      favourites
      description(asHtml: false)
      media(sort: POPULARITY_DESC, perPage: 3, type: ANIME) {
        edges {
          characterRole
          voiceActors(language: JAPANESE, sort: FAVOURITES_DESC) {
            name { full }
          }
          node {
            id
            idMal
            title { english romaji }
          }
        }
      }
    }
  }
}
"""


# ─── Helpers ──────────────────────────────────────────────────────────

def clean_text(text: str, max_len: int = 900) -> str:
    if not text:
        return ""
    text = re.sub(r"~!(.+?)!~", "", text, flags=re.S)
    text = re.sub(r"<br\s*/?>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = re.sub(r"__([^_]+)__", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"\(Source:.*?\)", "", text, flags=re.I | re.S)
    text = re.sub(r"^(?:Details\s+Clubs\s+Pictures\s*)+", "", text, flags=re.I)
    text = re.sub(r"\s+", " ", text).strip()
    if len(text) > max_len:
        text = text[: max_len - 3].rsplit(" ", 1)[0] + "..."
    return text


def format_date(d: dict | None) -> str:
    if not d:
        return ""
    y = d.get("year")
    m = d.get("month")
    day = d.get("day")
    if not y:
        return ""
    if m and day:
        return f"{int(y):04d}-{int(m):02d}-{int(day):02d}"
    if m:
        return f"{int(y):04d}-{int(m):02d}"
    return f"{int(y):04d}"


def post_anilist(query: str, variables: dict, max_attempts: int = 6) -> dict | None:
    payload = json.dumps({"query": query, "variables": variables}).encode("utf-8")
    for attempt in range(max_attempts):
        req = urllib.request.Request(
            ANILIST_URL,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": "KuroAnime-VegetaDeepTrainer/2.0",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=22) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 429:
                wait = int(e.headers.get("Retry-After") or 20) + 2
                print(f"  [AniList 429] Sleeping {wait}s...", flush=True)
                time.sleep(wait)
                continue
            print(f"  [AniList HTTP {e.code}] attempt {attempt + 1}/{max_attempts}", flush=True)
            time.sleep(2.0 * (attempt + 1))
        except Exception as e:
            print(f"  [AniList err] {e} (attempt {attempt + 1}/{max_attempts})", flush=True)
            time.sleep(2.0 * (attempt + 1))
    return None


def write_gz_json(filename: str, obj) -> int:
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    comp = gzip.compress(raw, compresslevel=6, mtime=0)
    for d in MIRROR_DIRS:
        if os.path.isdir(d):
            out = os.path.join(d, filename)
            with open(out, "wb") as f:
                f.write(comp)
    return len(comp)


def load_gz_json(filename: str, default):
    path = os.path.join(MIRROR_DIRS[0], filename)
    if os.path.exists(path):
        try:
            with gzip.open(path, "rb") as f:
                return json.loads(f.read().decode("utf-8"))
        except Exception as e:
            print(f"  [WARN] Could not load {path}: {e}", flush=True)
    return default


def extract_relations(m: dict) -> list[dict]:
    out = []
    for edge in ((m.get("relations") or {}).get("edges") or []):
        rt = edge.get("relationType") or ""
        if rt not in ("SEQUEL", "PREQUEL", "SIDE_STORY", "PARENT", "ALTERNATIVE", "SPIN_OFF"):
            continue
        node = edge.get("node") or {}
        if node.get("type") != "ANIME":
            continue
        t_obj = node.get("title") or {}
        title = (t_obj.get("english") or t_obj.get("romaji") or "").strip()
        if not title:
            continue
        out.append({
            "t": rt,
            "id": node.get("id"),
            "n": title[:100],
            "f": node.get("format") or "",
            "s": node.get("status") or "",
            "y": node.get("seasonYear") or None,
        })
        if len(out) >= 6:
            break
    return out


def build_mal_entry(m: dict) -> tuple[dict, list[int]]:
    title_obj = m.get("title") or {}
    studios = [s["name"] for s in ((m.get("studios") or {}).get("nodes") or []) if s.get("name")][:3]
    tags = [
        t["name"]
        for t in (m.get("tags") or [])
        if t.get("name") and not t.get("isMediaSpoiler") and (t.get("rank") or 0) >= 50
    ][:12]
    chars = []
    cids = []
    for edge in ((m.get("characters") or {}).get("edges") or []):
        node = edge.get("node") or {}
        cid = node.get("id")
        if cid:
            cids.append(int(cid))
        name_obj = node.get("name") or {}
        full = (name_obj.get("full") or "").strip()
        if not full:
            continue
        alts = [a.strip() for a in (name_obj.get("alternative") or []) if a and a.strip()][:3]
        vas = [v["name"]["full"] for v in (edge.get("voiceActors") or []) if (v.get("name") or {}).get("full")]
        c_rec = {
            "n": full,
            "r": "M" if edge.get("role") == "MAIN" else "S",
            "a": alts,
        }
        if vas:
            c_rec["va"] = vas[0]
        chars.append(c_rec)

    syns = [s.strip() for s in (m.get("synonyms") or []) if s and s.strip()][:6]
    tr = m.get("trailer") or {}
    tr_url = f"https://www.youtube.com/watch?v={tr['id']}" if tr.get("site") == "youtube" and tr.get("id") else ""
    next_ep = m.get("nextAiringEpisode") or None
    sd = format_date(m.get("startDate"))
    rels = extract_relations(m)

    entry = {
        "mal": m.get("idMal"),
        "en": title_obj.get("english") or "",
        "ro": title_obj.get("romaji") or "",
        "syn": syns,
        "st": studios,
        "tg": tags,
        "ch": chars,
        "ds": clean_text(m.get("description") or "", max_len=900),
    }
    if m.get("status"):
        entry["stat"] = m["status"]
    if m.get("format"):
        entry["fmt"] = m["format"]
    if m.get("episodes"):
        entry["ep"] = m["episodes"]
    if m.get("season"):
        entry["sn"] = m["season"]
    if m.get("seasonYear"):
        entry["sy"] = m["seasonYear"]
    if sd:
        entry["sd"] = sd
    if m.get("averageScore"):
        entry["sc"] = round(float(m["averageScore"]) / 10.0, 1)
    if next_ep and next_ep.get("episode"):
        entry["nxt"] = {"ep": int(next_ep["episode"]), "at": int(next_ep.get("airingAt") or 0)}
    if tr_url:
        entry["tr"] = tr_url
    if rels:
        entry["rel"] = rels
    return entry, cids


def collect_catalog_anilist_ids() -> tuple[list[int], set[int]]:
    """Return (sorted_ids_by_popularity, set_of_recent_2025_plus_ids) across all 3 server DBs."""
    ids_with_pop: dict[int, int] = {}
    recent_ids: set[int] = set()
    for db_path in (HIANIME_DB, MUNIB_DB, HASEEB_DB):
        if not os.path.exists(db_path):
            continue
        conn = sqlite3.connect(db_path)
        cols = {r[1] for r in conn.execute("PRAGMA table_info(anime)").fetchall()}
        has_pop = "anilist_popularity" in cols
        has_year = "season_year" in cols
        has_status = "status" in cols
        sel_pop = "COALESCE(anilist_popularity, 0)" if has_pop else "0"
        sel_year = "COALESCE(season_year, 0)" if has_year else "0"
        sel_st = "COALESCE(status, '')" if has_status else "''"
        for al_id, pop, yr, st in conn.execute(
            f"SELECT anilist_id, {sel_pop}, {sel_year}, {sel_st} FROM anime WHERE anilist_id IS NOT NULL AND anilist_id > 0"
        ):
            aid = int(al_id)
            ids_with_pop[aid] = max(ids_with_pop.get(aid, 0), int(pop or 0))
            if int(yr or 0) >= 2025 or ("airing" in str(st).lower()) or ("releas" in str(st).lower()):
                recent_ids.add(aid)
        conn.close()
    sorted_ids = [k for k, _ in sorted(ids_with_pop.items(), key=lambda x: -x[1])]
    return sorted_ids, recent_ids


def build_upcoming_record(m: dict, bucket: str) -> dict:
    title_obj = m.get("title") or {}
    studios = [s["name"] for s in ((m.get("studios") or {}).get("nodes") or []) if s.get("name")][:3]
    genres = [g for g in (m.get("genres") or []) if g][:6]
    tags = [
        t["name"]
        for t in (m.get("tags") or [])
        if t.get("name") and not t.get("isMediaSpoiler") and (t.get("rank") or 0) >= 55
    ][:10]
    chars = []
    for edge in ((m.get("characters") or {}).get("edges") or []):
        name_obj = (edge.get("node") or {}).get("name") or {}
        full = (name_obj.get("full") or "").strip()
        if not full:
            continue
        vas = [v["name"]["full"] for v in (edge.get("voiceActors") or []) if (v.get("name") or {}).get("full")]
        chars.append({"n": full, "r": "M" if edge.get("role") == "MAIN" else "S", **({"va": vas[0]} if vas else {})})

    tr = m.get("trailer") or {}
    tr_url = f"https://www.youtube.com/watch?v={tr['id']}" if tr.get("site") == "youtube" and tr.get("id") else ""
    next_ep = m.get("nextAiringEpisode") or None
    cover = (m.get("coverImage") or {}).get("extraLarge") or (m.get("coverImage") or {}).get("large") or ""

    return {
        "al": int(m["id"]),
        "mal": m.get("idMal"),
        "t": (title_obj.get("english") or title_obj.get("romaji") or "").strip(),
        "ro": (title_obj.get("romaji") or "").strip(),
        "nat": (title_obj.get("native") or "").strip(),
        "syn": [s.strip() for s in (m.get("synonyms") or []) if s and s.strip()][:5],
        "fmt": m.get("format") or "TV",
        "stat": m.get("status") or "",
        "bucket": bucket,
        "sn": m.get("season") or "",
        "sy": m.get("seasonYear") or None,
        "sd": format_date(m.get("startDate")),
        "ep": m.get("episodes") or None,
        "dur": m.get("duration") or None,
        "sc": round(float(m["averageScore"]) / 10.0, 1) if m.get("averageScore") else None,
        "pop": int(m.get("popularity") or 0),
        "fav": int(m.get("favourites") or 0),
        "st": studios,
        "g": genres,
        "tg": tags,
        "ch": chars,
        "ds": clean_text(m.get("description") or "", max_len=720),
        "img": cover,
        "ban": m.get("bannerImage") or "",
        "tr": tr_url,
        "nxt": ({"ep": int(next_ep["episode"]), "at": int(next_ep.get("airingAt") or 0)} if next_ep and next_ep.get("episode") else None),
        "rel": extract_relations(m),
    }


def fetch_season_pages(label: str, variables: dict, max_pages: int = 3) -> list[dict]:
    results = []
    for page in range(1, max_pages + 1):
        v = dict(variables)
        v["page"] = page
        v["perPage"] = 50
        res = post_anilist(SEASON_DISCOVERY_QUERY, v)
        page_obj = ((res or {}).get("data") or {}).get("Page") or {}
        media = page_obj.get("media") or []
        results.extend(media)
        print(f"  [{label}] page {page}/{max_pages}: +{len(media)} items (total {len(results)})", flush=True)
        if not (page_obj.get("pageInfo") or {}).get("hasNextPage"):
            break
        time.sleep(1.1)
    return results


def main():
    t_start = time.time()
    today_iso = dt.date.today().isoformat()
    print("=" * 72, flush=True)
    print(f"Vegeta AI Deep Trainer Starting ({today_iso})", flush=True)
    print("=" * 72, flush=True)

    # ── Phase 1: Load existing knowledge & discover ALL missing + recent IDs ──
    knowledge: dict = load_gz_json("vegeta_mal_knowledge.json.gz", {})
    print(f"[Phase 1] Loaded existing vegeta_mal_knowledge: {len(knowledge)} entries", flush=True)

    all_ids, recent_ids = collect_catalog_anilist_ids()
    missing_ids = [aid for aid in all_ids if str(aid) not in knowledge]
    # Refresh recent (2025+) entries that lack status/nextAiring/relations or are currently airing/unreleased
    refresh_ids = []
    for aid in recent_ids:
        entry = knowledge.get(str(aid))
        if not entry:
            continue
        if not entry.get("stat") or entry.get("stat") in ("RELEASING", "NOT_YET_RELEASED"):
            refresh_ids.append(aid)

    todo_mal = list(dict.fromkeys(missing_ids + refresh_ids))
    print(
        f"[Phase 1] Catalog unique AniList IDs: {len(all_ids)} | Missing: {len(missing_ids)} | "
        f"Recent 2025-2027 refresh: {len(refresh_ids)} | Total batch fetches: {len(todo_mal)}",
        flush=True,
    )

    new_char_ids: set[int] = set()
    batch_size = 50
    total_batches = (len(todo_mal) + batch_size - 1) // batch_size

    for i in range(0, len(todo_mal), batch_size):
        batch = todo_mal[i : i + batch_size]
        bnum = (i // batch_size) + 1
        res = post_anilist(BATCH_MEDIA_QUERY, {"ids": batch, "page": 1})
        media_list = (((res or {}).get("data") or {}).get("Page") or {}).get("media") or []
        returned = set()
        for m in media_list:
            aid_s = str(m["id"])
            returned.add(aid_s)
            entry, cids = build_mal_entry(m)
            knowledge[aid_s] = entry
            if int(m.get("seasonYear") or 0) >= 2025 or m.get("status") in ("RELEASING", "NOT_YET_RELEASED"):
                new_char_ids.update(cids[:4])
        for aid in batch:
            s_aid = str(aid)
            if s_aid not in returned and s_aid not in knowledge:
                knowledge[s_aid] = {"mal": None, "ch": [], "tg": [], "syn": [], "st": [], "ds": ""}

        if bnum % 15 == 0 or bnum == total_batches:
            sz = write_gz_json("vegeta_mal_knowledge.json.gz", knowledge)
            print(f"  [MAL Batch {bnum}/{total_batches}] saved {len(knowledge)} entries ({sz/1024:.1f} KB)", flush=True)
        time.sleep(1.1)

    # ── Phase 2: Dedicated New (2026), Currently Airing & Upcoming (2027+) DB ──
    print("\n[Phase 2] Discovering New 2026, Airing Now & Upcoming 2027+ anime from AniList...", flush=True)
    upcoming_by_al: dict[int, dict] = {}

    queries = [
        ("airing_now", {"status": "RELEASING", "sort": ["POPULARITY_DESC"]}, 4),
        ("fall_2026", {"season": "FALL", "seasonYear": 2026, "sort": ["POPULARITY_DESC"]}, 3),
        ("winter_2027", {"season": "WINTER", "seasonYear": 2027, "sort": ["POPULARITY_DESC"]}, 3),
        ("spring_2027", {"season": "SPRING", "seasonYear": 2027, "sort": ["POPULARITY_DESC"]}, 2),
        ("summer_2027", {"season": "SUMMER", "seasonYear": 2027, "sort": ["POPULARITY_DESC"]}, 2),
        ("fall_2027", {"season": "FALL", "seasonYear": 2027, "sort": ["POPULARITY_DESC"]}, 1),
        ("upcoming_popular", {"status": "NOT_YET_RELEASED", "sort": ["POPULARITY_DESC"]}, 4),
        ("new_2026_top", {"seasonYear": 2026, "sort": ["SCORE_DESC", "POPULARITY_DESC"]}, 2),
    ]

    for bucket, vars_dict, pages in queries:
        media_items = fetch_season_pages(bucket, vars_dict, max_pages=pages)
        for m in media_items:
            al_id = int(m["id"])
            # Also enrich vegeta_mal_knowledge with every new/airing/upcoming title!
            mal_entry, cids = build_mal_entry(m)
            knowledge[str(al_id)] = mal_entry
            new_char_ids.update(cids[:4])

            rec = build_upcoming_record(m, bucket)
            existing = upcoming_by_al.get(al_id)
            if not existing or (existing["bucket"] == "upcoming_popular" and bucket != "upcoming_popular"):
                upcoming_by_al[al_id] = rec

    # Sort cleanly by status priority then popularity
    upcoming_list = sorted(
        upcoming_by_al.values(),
        key=lambda x: (x.get("pop") or 0, x.get("fav") or 0),
        reverse=True,
    )
    bucket_counts: dict[str, int] = {}
    for r in upcoming_list:
        b = r.get("bucket") or "other"
        bucket_counts[b] = bucket_counts.get(b, 0) + 1

    upcoming_payload = {
        "synced_at": today_iso,
        "count": len(upcoming_list),
        "buckets": bucket_counts,
        "items": upcoming_list,
    }
    up_sz = write_gz_json("vegeta_upcoming_knowledge.json.gz", upcoming_payload)
    mal_sz = write_gz_json("vegeta_mal_knowledge.json.gz", knowledge)
    print(f"  [Phase 2] Saved vegeta_upcoming_knowledge.json.gz: {len(upcoming_list)} titles ({up_sz/1024:.1f} KB) | buckets={bucket_counts}", flush=True)
    print(f"  [Phase 2] Updated vegeta_mal_knowledge.json.gz: {len(knowledge)} entries ({mal_sz/1024:.1f} KB)", flush=True)

    # ── Phase 3: Clean & Expand Deep Character Lore + Seiyuu (2025-2027) ──
    print("\n[Phase 3] Cleaning & expanding vegeta_char_lore.json.gz with new/upcoming characters...", flush=True)
    lore_list: list[dict] = load_gz_json("vegeta_char_lore.json.gz", [])
    existing_cids = {int(c["cid"]) for c in lore_list if c.get("cid")}

    # Clean noisy MAL header prefixes from existing bios
    cleaned_count = 0
    for c in lore_list:
        bio = c.get("bio") or ""
        new_bio = re.sub(r"^(?:Details\s+Clubs\s+Pictures\s*)+", "", bio, flags=re.I)
        new_bio = re.sub(r"^(?:Age:\s*[^.]*?\s+)?(?:Birthday:\s*[^.]*?\s+)?(?:Height:\s*[^.]*?\s+)?", "", new_bio, count=0)
        new_bio = new_bio.strip()
        if new_bio != bio and len(new_bio) >= 30:
            c["bio"] = new_bio
            cleaned_count += 1
    print(f"  Cleaned {cleaned_count} existing character bios (removed scraped header artifacts).", flush=True)

    # Fetch rich bios & seiyuu for brand-new 2025-2027 characters (cap at 650 new chars per run)
    todo_cids = sorted(new_char_ids - existing_cids)[:650]
    print(f"  Discovered {len(new_char_ids - existing_cids)} new 2025-2027 characters; fetching top {len(todo_cids)}...", flush=True)
    added_chars = 0
    c_batches = (len(todo_cids) + 49) // 50
    for i in range(0, len(todo_cids), 50):
        batch = todo_cids[i : i + 50]
        bnum = (i // 50) + 1
        res = post_anilist(CHAR_BATCH_QUERY, {"ids": batch})
        chars = (((res or {}).get("data") or {}).get("Page") or {}).get("characters") or []
        for ch in chars:
            cid = ch.get("id")
            if not cid or int(cid) in existing_cids:
                continue
            name_obj = ch.get("name") or {}
            full_name = (name_obj.get("full") or "").strip()
            if not full_name:
                continue
            alts = [a.strip() for a in (name_obj.get("alternative") or []) if a and len(a.strip()) >= 2][:4]
            native = (name_obj.get("native") or "").strip()
            edges = (ch.get("media") or {}).get("edges") or []
            al_id = mal_id = None
            anime_title = va_name = ""
            role = "S"
            if edges:
                ed0 = edges[0]
                node0 = ed0.get("node") or {}
                al_id = node0.get("id")
                mal_id = node0.get("idMal")
                t0 = node0.get("title") or {}
                anime_title = (t0.get("english") or t0.get("romaji") or "").strip()
                role = "M" if ed0.get("characterRole") == "MAIN" else "S"
                vas = ed0.get("voiceActors") or []
                if vas:
                    va_name = ((vas[0].get("name") or {}).get("full") or "").strip()
            bio = clean_text(ch.get("description") or "", max_len=620)
            # Store even concise entries if they have a seiyuu/anime link or bio
            lore_list.append({
                "cid": int(cid),
                "n": full_name,
                "nat": native,
                "a": alts,
                "r": role,
                "g": (ch.get("gender") or "").strip(),
                "age": (ch.get("age") or "").strip()[:24],
                "bt": (ch.get("bloodType") or "").strip()[:8],
                "fav": int(ch.get("favourites") or 0),
                "al": int(al_id) if al_id else None,
                "mal": int(mal_id) if mal_id else None,
                "t": anime_title,
                "va": va_name,
                "bio": bio,
            })
            existing_cids.add(int(cid))
            added_chars += 1
        if bnum % 5 == 0 or bnum == c_batches:
            print(f"  [Char Lore Batch {bnum}/{c_batches}] +{added_chars} new characters fetched", flush=True)
        time.sleep(0.9)

    lore_list.sort(key=lambda x: int(x.get("fav") or 0), reverse=True)
    lore_sz = write_gz_json("vegeta_char_lore.json.gz", lore_list)
    print(
        f"  [Phase 3] Saved vegeta_char_lore.json.gz: {len(lore_list)} total chars "
        f"(+{added_chars} new 2025-2027 chars, {lore_sz/1024:.1f} KB)",
        flush=True,
    )

    elapsed = time.time() - t_start
    print("=" * 72, flush=True)
    print(f"Vegeta AI Deep Training Complete in {elapsed:.1f}s!", flush=True)
    print(f"  MAL/AniList Knowledge: {len(knowledge)} anime ({mal_sz/1024:.1f} KB)", flush=True)
    print(f"  New/Upcoming 2026-2027: {len(upcoming_list)} anime ({up_sz/1024:.1f} KB)", flush=True)
    print(f"  Character Lore & Seiyuu: {len(lore_list)} chars ({lore_sz/1024:.1f} KB)", flush=True)
    print("=" * 72, flush=True)


if __name__ == "__main__":
    main()
