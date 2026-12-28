"""Vegeta self-update agent.

Runs unattended (GitHub Actions cron or manually) and keeps Vegeta's offline
brain current without a human:

  1. Decide the mode: full universe crawl if coverage is thin (self-bootstrap),
     otherwise an incremental crawl of new / recently-updated / airing titles.
  2. Run the deep trainer (airing + upcoming buckets, character lore, seiyuu).
  3. Validate the result (loads, did not shrink, schema sane).  If validation
     fails, restore the previous knowledge file so a bad run can never ship.
  4. Write vegeta_agent_status.json (last run, totals, newly learned titles,
     rolling history) that the API exposes at /api/vegeta/agent-status.

Usage:
  python scripts/vegeta_self_update.py [--full] [--days 3]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shutil
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import train_vegeta_deep as D  # noqa: E402
import vegeta_universe as U  # noqa: E402

# Below this many entries the agent assumes it has never been fully trained.
BOOTSTRAP_THRESHOLD = 18000
KNOWLEDGE = "vegeta_mal_knowledge.json.gz"
STATUS = "vegeta_agent_status.json"
MAX_HISTORY = 30


def _write_plain_json(filename: str, obj) -> None:
    raw = json.dumps(obj, ensure_ascii=False, indent=1).encode("utf-8")
    for d in D.MIRROR_DIRS:
        if os.path.isdir(d):
            with open(os.path.join(d, filename), "wb") as f:
                f.write(raw)


def _load_status() -> dict:
    p = os.path.join(D.MIRROR_DIRS[0], STATUS)
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _validate(knowledge: dict, before: int) -> list[str]:
    problems = []
    if len(knowledge) < before * 0.98:
        problems.append(f"knowledge shrank {before} -> {len(knowledge)}")
    sample = [v for v in list(knowledge.values())[:500] if isinstance(v, dict)]
    if len(sample) < min(500, len(knowledge)):
        problems.append("non-dict entries found")
    named = sum(1 for v in knowledge.values() if v.get("en") or v.get("ro"))
    if named < len(knowledge) * 0.9:
        problems.append(f"too many nameless entries ({named}/{len(knowledge)})")
    return problems


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--full", action="store_true", help="force a full universe crawl")
    ap.add_argument("--days", type=int, default=3, help="incremental lookback window")
    args = ap.parse_args()

    t0 = time.time()
    today = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    knowledge = D.load_gz_json(KNOWLEDGE, {})
    before_ids = set(knowledge)
    before = len(knowledge)

    # Keep a backup so a failed validation can be rolled back.
    backup = os.path.join(D.MIRROR_DIRS[0], KNOWLEDGE)
    backup_copy = backup + ".bak"
    if os.path.exists(backup):
        shutil.copyfile(backup, backup_copy)

    mode = "full" if (args.full or before < BOOTSTRAP_THRESHOLD) else "incremental"
    print(f"[agent] {today} mode={mode} (known entries: {before})", flush=True)

    found = U.crawl_full(knowledge) if mode == "full" else U.crawl_incremental(args.days, knowledge)
    merged, new_ids, updated = U.merge(knowledge, found)
    problems = _validate(merged, before)
    if problems:
        print("[agent] VALIDATION FAILED, keeping previous knowledge:", problems, file=sys.stderr)
        return 2
    D.write_gz_json(KNOWLEDGE, merged)
    print(f"[agent] universe: {before} -> {len(merged)} (+{len(new_ids)} new, {updated} updated)", flush=True)

    # Deep trainer: airing/upcoming buckets + character lore & seiyuu.
    try:
        D.main()
    except SystemExit:
        pass
    except Exception as e:  # never lose the universe crawl because lore failed
        print(f"[agent] deep trainer error (non-fatal): {e}", file=sys.stderr, flush=True)

    final = D.load_gz_json(KNOWLEDGE, {})
    problems = _validate(final, before)
    if problems:
        print("[agent] POST-TRAIN VALIDATION FAILED, restoring backup:", problems, file=sys.stderr)
        if os.path.exists(backup_copy):
            raw = open(backup_copy, "rb").read()
            for d in D.MIRROR_DIRS:
                if os.path.isdir(d):
                    open(os.path.join(d, KNOWLEDGE), "wb").write(raw)
        return 2
    if os.path.exists(backup_copy):
        os.remove(backup_copy)

    learned = []
    for k in sorted(set(final) - before_ids, key=lambda x: -(final[x].get("pop") or 0))[:40]:
        v = final[k]
        learned.append({"id": int(k), "title": v.get("en") or v.get("ro") or "", "fmt": v.get("fmt", ""), "year": v.get("sy")})

    lore = D.load_gz_json("vegeta_char_lore.json.gz", [])
    upcoming = D.load_gz_json("vegeta_upcoming_knowledge.json.gz", {})
    status = _load_status()
    history = status.get("history", [])
    history.append({"at": today, "mode": mode, "added": len(set(final) - before_ids), "total": len(final)})
    _write_plain_json(STATUS, {
        "last_run": today,
        "mode": mode,
        "seconds": round(time.time() - t0, 1),
        "anime_known": len(final),
        "characters_known": len(lore),
        "upcoming_tracked": upcoming.get("count", 0) if isinstance(upcoming, dict) else 0,
        "newly_learned": learned,
        "history": history[-MAX_HISTORY:],
    })
    print(f"[agent] done in {time.time() - t0:.0f}s: {len(final)} anime, {len(lore)} characters", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
