# Pain-point database

A free SQLite database of NRI pain points, their search demand, and their solutions. The same data can be loaded into Cloudflare D1 (free plan) for the live site.

## Files

| File | What it is | Edit it? |
|---|---|---|
| `../data/taxonomy.json` | The 12 topics and the country list | Yes |
| `../data/pain_points.json` | Every pain point: title, topic, countries, related pain points, and the search patterns that link queries to it | Yes |
| `../data/solutions/*.json` | One file per solved pain point: short answer, full answer, steps, official sources | Yes |
| `../data/gsc-YYYY-MM-DD/` | Unzipped Search Console exports | Add new ones |
| `schema.sql` | Table definitions | Rarely |
| `painpoints.db` | Generated SQLite database | No, rebuild it |
| `seed_d1.sql` | Generated SQL for Cloudflare D1 | No, rebuild it |
| `pain_points_report.csv` | Generated ranking of pain points by demand | No, rebuild it |

## Rebuild

```
python scripts/build_db.py
```

It uses the newest `data/gsc-*` folder. The output lists every pain point by demand and any search queries that matched nothing, so you can add a pattern or a new pain point.

## Status of a pain point

`open` (no answer yet) → `drafting` → `needs_review` (written, waiting for a person to check facts and links) → `solved` (checked; set `last_verified_at`) → `outdated` (rules changed).

Only `solved` pain points should appear on the public site.

## Add a solution

1. Copy `data/solutions/nre-vs-nro-which-account.json` and rename it to the pain point's slug.
2. Write the answer, steps and official sources.
3. After checking the facts and filling in every source `url`, set `"status": "solved"`, `"author_type": "editor"` and `"last_verified_at": "YYYY-MM-DD"`, and mark each checked source `"verified": true`.
4. Rebuild.

## Preview the pages

```
python scripts/build_preview.py
python -m http.server 8766 --directory preview
```

Then open http://localhost:8766/solved/. Drafts are shown with a "Draft: not yet checked" badge and a preview banner, and the pages are marked `noindex`.

For the live site, run `python scripts/build_preview.py --public-only`. That includes only `solved` pain points, removes the banner and `noindex`, and the files in `preview/solved/` can be copied into the website's `solved/` folder.

## Load into Cloudflare D1 (free)

```
npx wrangler d1 create painpoints
npx wrangler d1 execute painpoints --remote --file=db/seed_d1.sql
```

Once the site is live, D1 becomes the home of community data (`votes`, `experiences`). From then on, seed only editor content to D1 rather than recreating the whole database, so community posts are not overwritten.
