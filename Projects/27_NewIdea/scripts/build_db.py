"""Build the pain-point database from the files in data/.

Creates (all generated, safe to delete and rebuild):
  db/painpoints.db            SQLite database to browse locally
  db/seed_d1.sql              the same data as SQL, ready for Cloudflare D1
  db/pain_points_report.csv   one row per pain point, ranked by demand

Usage:
  python scripts/build_db.py                 # uses the newest data/gsc-* export
  python scripts/build_db.py --gsc data/gsc-2026-12-06
"""
import argparse
import csv
import json
import re
import sqlite3
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
DB_DIR = ROOT / "db"


def say(text: str) -> None:
    sys.stdout.buffer.write((text + "\n").encode("utf-8"))


def newest_gsc_dir() -> Path:
    dirs = sorted(DATA.glob("gsc-*"))
    if not dirs:
        raise SystemExit("No data/gsc-* folder found. Unzip a Search Console export into data/gsc-YYYY-MM-DD.")
    return dirs[-1]


def gsc_period(gsc_dir: Path) -> str:
    chart = gsc_dir / "Chart.csv"
    if not chart.exists():
        return ""
    dates = [r["Date"] for r in csv.DictReader(open(chart, encoding="utf-8")) if r.get("Date")]
    return f"{min(dates)}..{max(dates)}" if dates else ""


def build(gsc_dir: Path) -> None:
    today = date.today().isoformat()
    taxonomy = json.loads((DATA / "taxonomy.json").read_text(encoding="utf-8"))
    seeds = json.loads((DATA / "pain_points.json").read_text(encoding="utf-8"))

    DB_DIR.mkdir(exist_ok=True)
    db_path = DB_DIR / "painpoints.db"
    db_path.unlink(missing_ok=True)
    conn = sqlite3.connect(db_path)
    conn.executescript((DB_DIR / "schema.sql").read_text(encoding="utf-8"))

    # Topics and countries.
    topic_ids = {}
    for i, t in enumerate(taxonomy["topics"], start=1):
        conn.execute("INSERT INTO topics (id, slug, name, description, sort_order) VALUES (?, ?, ?, ?, ?)",
                     (i, t["slug"], t["name"], t["description"], i))
        topic_ids[t["slug"]] = i
    country_codes = set()
    for c in taxonomy["countries"]:
        conn.execute("INSERT INTO countries (code, name) VALUES (?, ?)", (c["code"], c["name"]))
        country_codes.add(c["code"])

    # Pain points.
    pp_ids, matchers = {}, []
    for i, p in enumerate(seeds["pain_points"], start=1):
        if p["topic"] not in topic_ids:
            raise SystemExit(f"Unknown topic '{p['topic']}' in pain point '{p['slug']}'")
        conn.execute("INSERT INTO pain_points (id, slug, title, topic_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
                     (i, p["slug"], p["title"], topic_ids[p["topic"]], today, today))
        pp_ids[p["slug"]] = i
        for code in p.get("countries", ["ALL"]):
            if code not in country_codes:
                raise SystemExit(f"Unknown country '{code}' in pain point '{p['slug']}'")
            conn.execute("INSERT INTO pain_point_countries VALUES (?, ?)", (i, code))
        matchers.append((i, [re.compile(m, re.IGNORECASE) for m in p.get("match", [])]))
    for p in seeds["pain_points"]:
        for rel in p.get("related", []):
            if rel not in pp_ids:
                raise SystemExit(f"Unknown related pain point '{rel}' in '{p['slug']}'")
            conn.execute("INSERT OR IGNORE INTO related_pain_points VALUES (?, ?)", (pp_ids[p["slug"]], pp_ids[rel]))

    # Search Console evidence: each query goes to the first pain point that matches.
    skip = [re.compile(s, re.IGNORECASE) for s in seeds.get("skip_patterns", [])]
    period = gsc_period(gsc_dir)
    unmatched, skipped, linked = [], 0, 0
    for r in csv.DictReader(open(gsc_dir / "Queries.csv", encoding="utf-8")):
        q = r["Top queries"].strip()
        if any(s.search(q) for s in skip):
            skipped += 1
            continue
        target = next((pid for pid, pats in matchers if any(p.search(q) for p in pats)), None)
        if target is None:
            unmatched.append((int(r["Impressions"]), q))
            continue
        conn.execute(
            "INSERT INTO evidence (pain_point_id, source, text, impressions, clicks, position, period, captured_at)"
            " VALUES (?, 'gsc', ?, ?, ?, ?, ?, ?)",
            (target, q, int(r["Impressions"]), int(r["Clicks"]), float(r["Position"]), period, today))
        linked += 1
    conn.execute("""UPDATE pain_points SET demand_score =
                    COALESCE((SELECT SUM(impressions) FROM evidence e WHERE e.pain_point_id = pain_points.id), 0)
                    + me_too_count""")

    # Solutions.
    for f in sorted((DATA / "solutions").glob("*.json")):
        s = json.loads(f.read_text(encoding="utf-8"))
        pid = pp_ids.get(s["pain_point"])
        if pid is None:
            raise SystemExit(f"{f.name}: unknown pain point '{s['pain_point']}'")
        cur = conn.execute(
            "INSERT INTO solutions (pain_point_id, short_answer, body_md, author_type, created_at, last_verified_at)"
            " VALUES (?, ?, ?, ?, ?, ?)",
            (pid, s["short_answer"], s.get("body_md"), s.get("author_type", "editor"), today, s.get("last_verified_at")))
        sid = cur.lastrowid
        for n, step in enumerate(s.get("steps", []), start=1):
            conn.execute("INSERT INTO solution_steps VALUES (?, ?, ?)", (sid, n, step))
        for src in s.get("sources", []):
            conn.execute("INSERT INTO sources (solution_id, title, publisher, url, kind, verified) VALUES (?, ?, ?, ?, ?, ?)",
                         (sid, src["title"], src.get("publisher"), src.get("url"), src.get("kind", "official"),
                          1 if src.get("verified") else 0))
        conn.execute("UPDATE pain_points SET status = ?, last_verified_at = ? WHERE id = ?",
                     (s.get("status", "needs_review"), s.get("last_verified_at"), pid))

    conn.commit()
    conn.execute("PRAGMA foreign_key_check")

    # Report ranked by demand.
    rows = conn.execute("""
        SELECT p.slug, p.title, t.name, p.status, p.demand_score,
               (SELECT COUNT(*) FROM evidence e WHERE e.pain_point_id = p.id),
               (SELECT ROUND(SUM(e.position * e.impressions) / NULLIF(SUM(e.impressions), 0), 1)
                  FROM evidence e WHERE e.pain_point_id = p.id)
        FROM pain_points p JOIN topics t ON t.id = p.topic_id
        ORDER BY p.demand_score DESC, p.slug""").fetchall()
    with open(DB_DIR / "pain_points_report.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["slug", "title", "topic", "status", "demand_score", "search_queries", "avg_position"])
        w.writerows(rows)

    # SQL dump for Cloudflare D1 (D1 rejects explicit transactions).
    with open(DB_DIR / "seed_d1.sql", "w", encoding="utf-8") as f:
        f.write("PRAGMA defer_foreign_keys = true;\n")
        for line in conn.iterdump():
            if line in ("BEGIN TRANSACTION;", "COMMIT;"):
                continue
            f.write(line + "\n")
    conn.close()

    say(f"Built {db_path.relative_to(ROOT)} from {gsc_dir.relative_to(ROOT)} (period {period or 'unknown'})")
    say(f"  {len(taxonomy['topics'])} topics, {len(pp_ids)} pain points, {linked} search queries linked, "
        f"{skipped} skipped (rate lookups, brand), {len(unmatched)} unmatched")
    say("\nPain points by demand:")
    for slug, title, topic, status, score, n, pos in rows:
        say(f"  {score:>5}  {status:<12} {topic:<22} {title}  ({n} queries, avg pos {pos})")
    if unmatched:
        say("\nUnmatched queries (add a pattern or a new pain point):")
        for impr, q in sorted(unmatched, reverse=True)[:25]:
            say(f"  {impr:>4}  {q}")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--gsc", type=Path, help="folder with an unzipped Search Console export")
    args = ap.parse_args()
    gsc_dir = (ROOT / args.gsc) if args.gsc and not args.gsc.is_absolute() else (args.gsc or newest_gsc_dir())
    build(gsc_dir)


if __name__ == "__main__":
    main()
