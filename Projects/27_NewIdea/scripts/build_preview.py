"""Generate static pages for nrifinancehub.com/solved from db/painpoints.db.

Visual style follows the MIT-licensed "murmur" template by 8B (https://8b.com/templates/murmur/):
maroon, butter and gold colour slabs, pill chips, round-ended shapes and a phone mockup.
Here the scattered "signals" are the real Google searches people typed, and the note is the answer.

Output: preview/solved/index.html and preview/solved/<slug>/index.html (plain HTML, works on Cloudflare Pages).

Usage: python scripts/build_preview.py [--public-only]
  --public-only  only pain points with status 'solved'; no preview banner, no noindex (for the live site)
"""
import argparse
import html
import json
import re
import shutil
import sqlite3
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "preview" / "solved"
SITE = "https://nrifinancehub.com"

# Topic slab colours, cycled: (background, text)
SLABS = [("#f59e0b", "#0f172a"), ("#1e2a45", "#f8fafc"), ("#00cdb0", "#0f172a"),
         ("#8b5cf6", "#f8fafc"), ("#263352", "#f8fafc"), ("#818cf8", "#0f172a")]

STATUS_LABEL = {
    "solved": ("Checked", "ok"),
    "needs_review": ("Draft, not yet checked", "draft"),
    "drafting": ("Being written", "draft"),
    "open": ("Not answered yet", "open"),
    "outdated": ("Out of date", "open"),
}

CSS = """
:root{--maroon:#f59e0b;--butter:#141e33;--brown:#f8fafc;--rust:#8b5cf6;--gold:#fbbf24;--ink:#0b1222;
--paper:#0f172a;--card:#1e2a45;--line:rgba(51,65,85,.7);--text2:#94a3b8;--r:28px}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--paper);color:var(--brown);font-family:'Rethink Sans',system-ui,sans-serif;font-size:17px;line-height:1.6}
h1,h2,h3,.display{font-family:'Gabarito',system-ui,sans-serif;font-weight:800;letter-spacing:-.02em;line-height:1.08;margin:0}
a{color:inherit}
.wrap{max-width:1160px;margin:0 auto;padding:0 22px}
.pill{display:inline-flex;align-items:center;gap:6px;border-radius:999px;padding:9px 18px;font-weight:600;font-size:15px;text-decoration:none;border:1.5px solid currentColor;background:transparent;cursor:pointer;font-family:inherit;color:inherit}
.pill.solid{background:var(--maroon);color:var(--butter);border-color:var(--maroon)}
.pill.solid:hover{background:#fbbf24;border-color:#fbbf24}
.pill.ghost:hover{background:rgba(248,250,252,.06)}
.pill.wa{background:#25d366;border-color:#25d366;color:#05230f}
.pill:disabled{opacity:.75;cursor:default}

/* top bar */
.bar{position:sticky;top:0;z-index:5;padding:14px 0;background:rgba(15,23,42,.92);backdrop-filter:blur(14px);border-bottom:1px solid var(--line)}
.bar .wrap{display:flex;align-items:center;justify-content:space-between;gap:14px}
.logo{background:var(--maroon);color:var(--butter);font-family:'Gabarito';font-weight:800;font-size:19px;padding:7px 16px;border-radius:999px;text-decoration:none}
.nav{display:flex;gap:4px;border:1.5px solid var(--line);border-radius:999px;padding:4px}
.nav a{padding:6px 14px;border-radius:999px;text-decoration:none;font-size:14px;font-weight:600}
.nav a:hover{background:rgba(248,250,252,.06)}
.nav a.cta{background:var(--maroon);color:var(--butter)}
.preview-note{background:var(--ink);color:var(--gold);text-align:center;font-size:13px;padding:7px 14px}

/* hero slab */
.hero{background:radial-gradient(ellipse at 85% 0%,rgba(245,158,11,.14),transparent 55%),radial-gradient(ellipse at 0% 100%,rgba(139,92,246,.12),transparent 50%),var(--butter);padding:34px 0 64px;border-radius:0 0 var(--r) var(--r);overflow:hidden}
.hero .grid{display:grid;grid-template-columns:1.25fr .75fr;gap:40px;align-items:center}
.crumb{font-size:14px;font-weight:600;opacity:.75;margin-bottom:14px}
.crumb a{text-decoration:none}.crumb a:hover{text-decoration:underline}
.hero h1{font-size:clamp(36px,5.4vw,66px);color:var(--brown)}
.lead{font-size:19px;max-width:560px;margin:18px 0 24px}
.ctas{display:flex;gap:12px;flex-wrap:wrap}
.chips{display:flex;flex-wrap:wrap;gap:9px;margin-top:34px;max-width:680px}
.chip{border:1.5px solid rgba(248,250,252,.22);border-radius:999px;padding:6px 14px;font-size:14px;background:var(--butter);
  animation:settle 1.1s cubic-bezier(.2,.8,.2,1) both;animation-delay:var(--d)}
.chip.hot{background:var(--maroon);color:var(--butter);border-color:var(--maroon)}
.chip small{opacity:.7;margin-left:6px}
a.chip{color:inherit;text-decoration:none;cursor:pointer;transition:translate .15s,box-shadow .15s}
a.chip:hover,a.chip:focus-visible{translate:0 -2px;box-shadow:0 4px 0 var(--maroon)}
@keyframes settle{from{opacity:0;transform:translate(var(--x),var(--y)) rotate(var(--r))}to{opacity:1;transform:none}}

/* phone mockup */
.phone{width:300px;max-width:100%;margin:0 auto;background:var(--ink);border-radius:46px;padding:12px;box-shadow:0 30px 60px rgba(0,0,0,.5);border:1px solid var(--line);transform:rotate(2deg)}
.screen{background:var(--paper);border-radius:36px;padding:22px 18px 20px;min-height:540px;display:flex;flex-direction:column}
.status{display:flex;justify-content:space-between;font-size:12px;font-weight:700;margin-bottom:18px}
.date{font-size:13px;opacity:.7}
.note{margin-top:12px;background:var(--maroon);color:var(--butter);border-radius:22px;padding:18px;flex:1}
.note .k{font-size:11px;text-transform:uppercase;letter-spacing:.08em;opacity:.8}
.note .say{font-family:'Gabarito';font-weight:700;font-size:19px;line-height:1.2;margin:6px 0 12px}
.note ul{margin:0;padding-left:18px;font-size:13px;line-height:1.45}
.note li{margin:5px 0}
.taps{display:flex;gap:6px;margin-top:14px}
.taps span{flex:1;text-align:center;font-size:12px;font-weight:700;border-radius:999px;padding:7px 4px;background:var(--butter);color:var(--maroon)}
.taps span+span{background:transparent;border:1.5px solid var(--butter);color:var(--butter)}
.foot-note{font-size:12px;opacity:.75;margin-top:12px}

/* sections */
section{padding:72px 0}
.kicker{font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;opacity:.7;margin-bottom:10px}
.sec-title{font-size:clamp(30px,4vw,46px);margin-bottom:28px;max-width:760px}

.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px}
.col{border-radius:var(--r);padding:24px 20px;min-height:250px;display:flex;flex-direction:column;justify-content:space-between;text-decoration:none}
.col h3{font-size:24px}
.col .n{font-family:'Gabarito';font-size:44px;font-weight:800;line-height:1}
.col .heard{font-size:14px;opacity:.85;border-top:1px solid currentColor;padding-top:10px;margin-top:14px}

.manifesto{background:linear-gradient(135deg,rgba(245,158,11,.16),rgba(139,92,246,.16)),var(--card);color:var(--brown);border:1px solid var(--line);border-radius:var(--r)}
.manifesto .three{display:grid;grid-template-columns:repeat(3,1fr);gap:28px;margin-top:10px}
.manifesto .num{font-family:'Gabarito';font-size:15px;font-weight:700;border:1.5px solid var(--maroon);color:var(--maroon);border-radius:999px;width:34px;height:34px;display:grid;place-items:center;margin-bottom:12px}
.manifesto h3{font-size:24px;margin-bottom:8px}
.manifesto p{opacity:.9;margin:0}

.topic-block{margin-bottom:46px}
.topic-head{display:flex;align-items:center;gap:12px;margin-bottom:14px}
.dot{width:16px;height:16px;border-radius:50%}
.topic-head h3{font-size:26px}
.rows{display:grid;gap:10px}
.row{display:flex;justify-content:space-between;align-items:center;gap:16px;background:var(--butter);border:1.5px solid var(--line);border-radius:22px;padding:16px 22px;text-decoration:none}
a.row:hover{border-color:var(--maroon)}
.row .t{font-weight:600;font-size:17px}
.row .meta{display:flex;align-items:center;gap:10px;white-space:nowrap;font-size:13px}
.tag{border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700}
.tag.ok{background:rgba(34,211,154,.15);color:#22d39a}.tag.draft{background:var(--gold);color:var(--ink)}.tag.open{background:transparent;border:1.5px solid var(--line)}
.arrow{width:34px;height:34px;border-radius:50%;background:var(--maroon);color:var(--butter);display:grid;place-items:center;font-weight:800}

/* answer page body */
.body{display:grid;grid-template-columns:1fr 320px;gap:40px;align-items:start}
.prose{background:var(--card);border-radius:var(--r);padding:34px 36px;border:1.5px solid var(--line)}
.prose h2{font-size:28px;margin:30px 0 12px}.prose h2:first-child{margin-top:0}
.prose h3{font-size:21px;margin:22px 0 8px}
.prose table{width:100%;border-collapse:separate;border-spacing:0;margin:14px 0;font-size:15px;display:block;overflow-x:auto;border:1.5px solid var(--line);border-radius:18px}
.prose th,.prose td{padding:10px 14px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
.prose th{background:var(--butter);font-family:'Gabarito';font-size:15px}
.prose tr:last-child td{border-bottom:0}
.prose em{opacity:.8}
.side{position:sticky;top:84px;display:grid;gap:12px}
.side .box{border-radius:22px;padding:20px}
.side .stat{font-family:'Gabarito';font-size:38px;font-weight:800;line-height:1}

.steps{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;counter-reset:s}
.steps li{counter-increment:s;border-radius:var(--r);padding:22px 20px;min-height:170px;font-size:16px}
.steps li:before{content:counter(s);display:grid;place-items:center;width:38px;height:38px;border-radius:50%;border:1.5px solid currentColor;font-family:'Gabarito';font-weight:800;margin-bottom:14px}

.dark{background:var(--ink);color:var(--brown);border-radius:var(--r) var(--r) 0 0}
.dark a{color:var(--brown)}
.split{display:grid;grid-template-columns:1fr 1fr;gap:40px}
.links{list-style:none;padding:0;margin:0;display:grid;gap:10px}
.links li a,.links li span.nolink-row{display:flex;justify-content:space-between;gap:12px;align-items:center;border:1.5px solid var(--line);border-radius:18px;padding:12px 16px;text-decoration:none}
.links li a:hover{border-color:var(--maroon)}
.needs{font-size:11px;font-weight:700;color:var(--ink);background:var(--gold);border-radius:999px;padding:2px 9px;white-space:nowrap}
.empty{opacity:.75;font-style:italic}
.disclaimer{font-size:13px;opacity:.7;margin-top:40px;border-top:1px solid var(--line);padding-top:16px}
.bigmail{font-family:'Gabarito';font-weight:800;font-size:clamp(30px,5vw,58px);line-height:1.05;margin:0 0 18px}

@media (max-width:900px){
  .hero .grid,.body,.split{grid-template-columns:1fr}
  .manifesto .three{grid-template-columns:1fr}
  .side{position:static}
  .nav a:not(.cta){display:none}
  .prose{padding:24px 20px}
  .row{flex-direction:column;align-items:flex-start}
}
@media (prefers-reduced-motion:reduce){.chip{animation:none}html{scroll-behavior:auto}}
"""

ME_TOO_JS = """
document.querySelectorAll('[data-metoo]').forEach(function (b) {
  var key = 'metoo:' + b.dataset.metoo, el = document.getElementById('metoo-count');
  function show() { if (localStorage.getItem(key)) { b.textContent = '\\u2714 You too'; b.disabled = true; } }
  function bump() { if (el) el.textContent = (parseInt(el.textContent.replace(/,/g, ''), 10) + 1).toLocaleString(); }
  if (localStorage.getItem(key)) bump();
  show();
  b.addEventListener('click', function () {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
    bump();
    show();
  });
});
"""


def esc(s) -> str:
    return html.escape(str(s or ""), quote=True)


def inline(text: str) -> str:
    t = esc(text)
    t = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", t)
    t = re.sub(r"(?<![\w*])_(.+?)_(?!\w)", r"<em>\1</em>", t)
    t = re.sub(r"\[(.+?)\]\(((?:https?://|\.\./)[^)\s]+)\)", r'<a href="\2" rel="noopener">\1</a>', t)
    return t


def markdown(md: str) -> str:
    """Render the small Markdown subset used in solutions: headings, lists, tables, bold, italics, links."""
    out, lines, i = [], (md or "").splitlines(), 0
    while i < len(lines):
        line = lines[i].rstrip()
        if not line:
            i += 1
        elif line.startswith("### "):
            out.append(f"<h3>{inline(line[4:])}</h3>"); i += 1
        elif line.startswith("## "):
            out.append(f"<h2>{inline(line[3:])}</h2>"); i += 1
        elif line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
                    rows.append(cells)
                i += 1
            head, body = rows[0], rows[1:]
            out.append("<table><thead><tr>" + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>"
                       + "".join("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>" for r in body)
                       + "</tbody></table>")
        elif line.startswith("- "):
            items = []
            while i < len(lines) and lines[i].startswith("- "):
                items.append(f"<li>{inline(lines[i][2:])}</li>"); i += 1
            out.append("<ul>" + "".join(items) + "</ul>")
        else:
            para = []
            while i < len(lines) and lines[i].strip() and not re.match(r"(#{2,3} |\||- )", lines[i]):
                para.append(lines[i].strip()); i += 1
            out.append(f"<p>{inline(' '.join(para))}</p>")
    return "\n".join(out)


def to_json(s: str) -> str:
    return json.dumps(s, ensure_ascii=False).replace("</", "<\\/")


def tag(status: str) -> str:
    label, cls = STATUS_LABEL.get(status, (status, "open"))
    return f'<span class="tag {cls}">{esc(label)}</span>'


def chips(queries) -> str:
    """Search queries as pill chips that drift in from scattered positions and settle into rows.
    The most searched quarter of the wordings shown (at least one) is highlighted in maroon."""
    out = []
    queries = [(q[0], q[1], q[2] if len(q) > 2 else None) for q in queries]
    counts = sorted((impr for _, impr, _ in queries), reverse=True)
    cutoff = counts[max(len(counts) // 4, 1) - 1] if counts else 0
    for i, (text, impr, href) in enumerate(queries):
        x, y, r = ((i * 53) % 140) - 70, ((i * 37) % 120) - 60, ((i * 29) % 36) - 18
        hot = impr >= cutoff
        cls = "chip hot" if hot else "chip"
        tip = ' title="One of the most searched wordings"' if hot else ""
        tag = "a" if href else "span"
        link = f' href="{esc(href)}"' if href else ""
        out.append(f'<{tag} class="{cls}"{link}{tip} style="--x:{x}px;--y:{y}px;--r:{r}deg;--d:{i * 45}ms">'
                   f'{esc(text)}<small>{impr}</small></{tag}>')
    key = ('<p style="font-size:.85rem;opacity:.75;margin:.6rem 0 0">Dark tags are the most searched wordings. '
           'The number on each tag is how often it was searched on Google in the last three months.</p>')
    return f'<div class="chips" aria-label="Real searches people typed">{"".join(out)}</div>{key}'


def phone(title: str, short: str, points: list, footer: str) -> str:
    items = "".join(f"<li>{esc(trim(p, 92))}</li>" for p in points[:3])
    return f"""<div class="phone" aria-hidden="true"><div class="screen">
<div class="status"><span>7:40</span><span>NRI Finance Hub</span></div>
<div class="date">{esc(title)}</div>
<div class="note"><div class="k">Your answer</div><div class="say">{esc(trim(short, 120))}</div>
<div class="k">Do this first</div><ul>{items}</ul>
<div class="taps"><span>Helped</span><span>Me too</span><span>Share</span></div></div>
<div class="foot-note">{esc(footer)}</div></div></div>"""


def trim(s: str, n: int) -> str:
    s = s or ""
    return s if len(s) <= n else s[: s.rfind(" ", 0, n)].rstrip(",;:") + "…"


def shell(title, description, canonical, body, preview, extra_head="") -> str:
    note = ('<div class="preview-note">Preview. Drafts are shown here and stay hidden on the live site until '
            'a person has checked them.</div>') if preview else ""
    return f"""<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(description)}">
<link rel="canonical" href="{esc(canonical)}">
{'<meta name="robots" content="noindex">' if preview else ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Gabarito:wght@700;800&family=Rethink+Sans:wght@400;600;700&display=swap" rel="stylesheet">
<style>{CSS}</style>
{extra_head}
</head><body>
{note}
<div class="bar"><div class="wrap">
<a class="logo" href="/solved/">NRI solved</a>
<nav class="nav"><a href="/solved/#how">How it works</a><a href="/solved/#problems">Problems</a><a href="/">NRI Finance Hub</a><a class="cta" href="/solved/#post">Post a problem</a></nav>
</div></div>
{body}
<script>{ME_TOO_JS}</script>
</body></html>
"""


def build(public_only: bool, out=None) -> None:
    global OUT
    if out:
        OUT = Path(out).resolve() / "solved"
    conn = sqlite3.connect(ROOT / "db" / "painpoints.db")
    conn.row_factory = sqlite3.Row
    statuses = ("solved",) if public_only else ("solved", "needs_review", "drafting")
    preview = not public_only

    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)

    def top_queries(pid, n):
        return [(r["text"], r["impressions"]) for r in conn.execute(
            "SELECT text, impressions FROM evidence WHERE pain_point_id = ? ORDER BY impressions DESC, text LIMIT ?", (pid, n))]

    def steps_of(sid):
        return [r["text"] for r in conn.execute("SELECT text FROM solution_steps WHERE solution_id = ? ORDER BY step_no", (sid,))]

    solved = conn.execute(f"""
        SELECT p.*, t.name AS topic_name, t.slug AS topic_slug, t.sort_order, s.id AS sid, s.short_answer, s.body_md,
               s.last_verified_at AS s_verified
        FROM pain_points p JOIN topics t ON t.id = p.topic_id
        JOIN solutions s ON s.pain_point_id = p.id AND s.is_current = 1
        WHERE p.status IN ({','.join('?' * len(statuses))})
        ORDER BY p.demand_score DESC""", statuses).fetchall()
    published = {r["slug"] for r in solved}

    # ---------- answer pages ----------
    for p in solved:
        steps = steps_of(p["sid"])
        sources = conn.execute("SELECT * FROM sources WHERE solution_id = ?", (p["sid"],)).fetchall()
        related = conn.execute("""SELECT r.slug, r.title, r.status FROM related_pain_points x
                                  JOIN pain_points r ON r.id = x.related_id WHERE x.pain_point_id = ?""", (p["id"],)).fetchall()
        experiences = conn.execute("""SELECT e.text, e.outcome, c.name AS country FROM experiences e
                                      LEFT JOIN countries c ON c.code = e.country_code
                                      WHERE e.pain_point_id = ? AND e.status = 'approved'
                                      ORDER BY e.helpful_count DESC""", (p["id"],)).fetchall()
        offers = conn.execute("SELECT * FROM offers WHERE pain_point_id = ? AND active = 1", (p["id"],)).fetchall()
        n_queries = conn.execute("SELECT COUNT(*) FROM evidence WHERE pain_point_id = ?", (p["id"],)).fetchone()[0]
        searches = p["demand_score"] - p["me_too_count"]

        url = f"{SITE}/solved/{p['slug']}/"
        share = "https://wa.me/?text=" + quote(p["title"] + " " + url)
        checked = f"Checked by a person on {p['s_verified']}" if p["s_verified"] else "Not yet checked by a person"

        step_html = "".join(
            f'<li style="background:{SLABS[i % len(SLABS)][0]};color:{SLABS[i % len(SLABS)][1]}">{inline(s)}</li>'
            for i, s in enumerate(steps))
        src_html = "".join(
            (f'<li><a href="{esc(s["url"])}" rel="noopener"><span>{esc(s["title"])}<br><small>{esc(s["publisher"])}</small></span><span>↗</span></a></li>'
             if s["url"] else
             f'<li><span class="nolink-row"><span>{esc(s["title"])}<br><small>{esc(s["publisher"])}</small></span><span class="needs">link to add</span></span></li>')
            for s in sources)
        rel_html = "".join(
            (f'<li><a href="/solved/{esc(r["slug"])}/"><span>{esc(r["title"])}</span><span>→</span></a></li>'
             if r["slug"] in published else
             f'<li><span class="nolink-row"><span>{esc(r["title"])}</span><span class="needs">not answered yet</span></span></li>')
            for r in related)
        exp_html = "".join(f'<div class="box" style="background:var(--card);border:1.5px solid var(--line)">'
                           f'<b>{esc(e["outcome"].replace("_", " ").title())}</b>{" · " + esc(e["country"]) if e["country"] else ""}'
                           f'<br>{esc(e["text"])}</div>' for e in experiences)
        offer_html = "".join(f'<div class="box" style="background:var(--butter)"><div class="kicker">{esc(o["disclosure"])}</div>'
                             f'<a class="pill solid" href="{esc(o["url"] or "#")}" rel="sponsored noopener">{esc(o["label"])}</a></div>'
                             for o in offers)

        faq = ('<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":'
               '[{"@type":"Question","name":' + to_json(p["title"]) + ',"acceptedAnswer":{"@type":"Answer","text":'
               + to_json(p["short_answer"]) + '}}]}</script>')

        metoo_html = (f'<div class="box" style="background:var(--butter)"><div class="stat" id="metoo-count">{p["me_too_count"]:,}</div>people said “me too”'
                      f'<div style="margin-top:12px"><button class="pill solid" data-metoo="{esc(p["slug"])}">I have this problem too</button></div></div>') if preview else ""
        if n_queries >= 2:
            lead_html = (f'<p class="lead">People asked this <b>{n_queries} different ways</b> on Google in the last three months. '
                         'Here is one clear answer.</p>')
            chips_html = chips([(t, n, '#answer') for t, n in top_queries(p['id'], 14)])
            stat_html = (f'<div class="box" style="background:var(--maroon);color:var(--butter)"><div class="stat">{searches:,}</div>'
                         'recent Google searches for this</div>')
        else:
            # No Search Console evidence yet: do not claim search numbers.
            lead_html = '<p class="lead">A question NRIs ask us often. Here is one clear answer, with the official rule behind it.</p>'
            chips_html = stat_html = ""
        body = f"""
<header class="hero"><div class="wrap grid">
<div>
<div class="crumb"><a href="/solved/">All problems</a> / {esc(p['topic_name'])} · {tag(p['status'])}</div>
<h1>{esc(p['title'])}</h1>
{lead_html}
<div class="ctas"><a class="pill solid" href="#answer">Read the answer</a><a class="pill ghost" href="#steps">Jump to the steps</a></div>
{chips_html}
</div>
<div>{phone(p['topic_name'], p['short_answer'], steps, checked)}</div>
</div></header>

<section id="answer"><div class="wrap body">
<article class="prose">
<div class="kicker">The short answer</div>
<p class="display" style="font-size:26px;line-height:1.25;margin:0 0 26px">{inline(p['short_answer'])}</p>
{markdown(p['body_md'])}
</article>
<aside class="side">
{stat_html}
{metoo_html}
<div class="box" style="background:var(--card);border:1.5px solid var(--line)">Know someone with the same question?
<div style="margin-top:12px"><a class="pill wa" href="{share}" target="_blank" rel="noopener">Share on WhatsApp</a></div></div>
{offer_html}
</aside>
</div></section>

<section id="steps" style="padding-top:0"><div class="wrap">
<div class="kicker">Step by step</div>
<h2 class="sec-title">Do it in {len(steps)} steps.</h2>
<ol class="steps">{step_html}</ol>
</div></section>

<section style="padding-top:0"><div class="wrap">
<div class="kicker">Worked for me</div>
<h2 class="sec-title">What happened when others did this.</h2>
{exp_html or '<p class="empty">No experiences shared yet. When sharing opens, tell others what worked for you, which bank, how long it took, and what to watch out for.</p>'}
</div></section>

<section class="dark"><div class="wrap">
<div class="split">
<div><div class="kicker">Next problems people like you had</div><ul class="links">{rel_html}</ul></div>
<div><div class="kicker">Official sources</div><ul class="links">{src_html}</ul></div>
</div>
<p class="disclaimer">General information, not personal financial, tax or legal advice. Rules change; check the official sources or a qualified adviser for your situation. {esc(checked)}.</p>
</div></section>
"""
        d = OUT / p["slug"]
        d.mkdir()
        (d / "index.html").write_text(shell(f"{p['title']} | NRI Finance Hub", p["short_answer"], url, body, preview, faq),
                                      encoding="utf-8")

    # ---------- index page ----------
    total_searches = conn.execute("SELECT COALESCE(SUM(impressions),0) FROM evidence").fetchone()[0]
    total_queries = conn.execute("SELECT COUNT(*) FROM evidence").fetchone()[0]
    n_problems = conn.execute("SELECT COUNT(*) FROM pain_points").fetchone()[0]
    published = {r["slug"] for r in solved}
    hero_q = [(r["text"], r["impressions"], f"{r['slug']}/" if r["slug"] in published else None) for r in conn.execute("""
        SELECT e.text, e.impressions, p.slug FROM evidence e JOIN pain_points p ON p.id = e.pain_point_id
        WHERE e.id IN (SELECT id FROM evidence e2 WHERE e2.pain_point_id = e.pain_point_id ORDER BY impressions DESC LIMIT 3)
        ORDER BY e.impressions DESC LIMIT 18""")]
    lead = solved[0] if solved else None
    phone_html = phone(lead["title"], lead["short_answer"], steps_of(lead["sid"]), "Most-searched NRI question this quarter") if lead else ""

    topics = conn.execute("""SELECT t.*, COALESCE(SUM(p.demand_score),0) AS demand, COUNT(p.id) AS n
                             FROM topics t LEFT JOIN pain_points p ON p.topic_id = t.id
                             GROUP BY t.id ORDER BY demand DESC""").fetchall()
    cols = []
    for i, t in enumerate([t for t in topics if t["n"]][:5]):
        bg, fg = SLABS[i % len(SLABS)]
        heard = conn.execute("""SELECT e.text FROM evidence e JOIN pain_points p ON p.id = e.pain_point_id
                                WHERE p.topic_id = ? ORDER BY e.impressions DESC LIMIT 1""", (t["id"],)).fetchone()
        cols.append(f'<a class="col" href="#t-{esc(t["slug"])}" style="background:{bg};color:{fg}">'
                    f'<div><div class="n">{t["demand"]:,}</div><h3>{esc(t["name"])}</h3></div>'
                    f'<div class="heard">Asked this quarter: “{esc(heard["text"]) if heard else "…"}”</div></a>')

    blocks = []
    for i, t in enumerate([t for t in topics if t["n"]]):
        rows = conn.execute("SELECT slug, title, status, demand_score FROM pain_points WHERE topic_id = ? "
                            "ORDER BY demand_score DESC", (t["id"],)).fetchall()
        items = []
        for r in rows:
            meta = f'<span class="meta">{tag(r["status"] if r["slug"] in published else "open")}<span>{("New" if not r["demand_score"] else f"{r['demand_score']:,} search" + ("es" if r["demand_score"] != 1 else ""))}</span>'
            if r["slug"] in published:
                items.append(f'<a class="row" href="/solved/{esc(r["slug"])}/"><span class="t">{esc(r["title"])}</span>{meta}<span class="arrow">→</span></span></a>')
            else:
                items.append(f'<div class="row"><span class="t">{esc(r["title"])}</span>{meta}</span></div>')
        blocks.append(f'<div class="topic-block" id="t-{esc(t["slug"])}"><div class="topic-head">'
                      f'<span class="dot" style="background:{SLABS[i % len(SLABS)][0]}"></span><h3>{esc(t["name"])}</h3></div>'
                      f'<div class="rows">{"".join(items)}</div></div>')

    body = f"""
<header class="hero"><div class="wrap grid">
<div>
<h1>{total_queries} ways to ask. One clear answer.</h1>
<p class="lead">NRIs typed these questions into Google {total_searches:,} times in three months. We group the same worry into one problem and answer it step by step, with the official rule behind it.</p>
<div class="ctas"><a class="pill solid" href="#problems">Find your problem</a><a class="pill ghost" href="#post">Post a problem</a></div>
{chips(hero_q)}
</div>
<div>{phone_html}</div>
</div></header>

<section><div class="wrap">
<div class="kicker">Where the questions are</div>
<h2 class="sec-title">Five topics hold most of the worry.</h2>
<div class="cols">{''.join(cols)}</div>
</div></section>

<section id="how" style="padding-top:0"><div class="wrap"><div class="manifesto" style="padding:56px 44px">
<div class="kicker">How every answer works</div>
<h2 class="sec-title">One answer. The steps. The rule behind it.</h2>
<div class="three">
<div><div class="num">1</div><h3>The answer</h3><p>The direct answer first, in plain words. No jargon you have to look up.</p></div>
<div><div class="num">2</div><h3>The steps</h3><p>What to do, in order: documents, forms, which bank or office, and the mistakes people make.</p></div>
<div><div class="num">3</div><h3>The proof</h3><p>The official rule it is based on, the date a person last checked it, and what worked for other NRIs.</p></div>
</div></div></div></section>

<section id="problems" style="padding-top:0"><div class="wrap">
<div class="kicker">{len(published)} answered · {n_problems} tracked</div>
<h2 class="sec-title">Every problem we track, most searched first.</h2>
{''.join(blocks)}
</div></section>

<section class="dark" id="post"><div class="wrap">
<div class="kicker">Not here?</div>
<p class="bigmail">Tell us your NRI money problem. If others have it too, we answer it next.</p>
<p>{'Posting opens when the site goes live. Until then, the most-searched problems are answered first.' if preview else 'Posting opens soon. Until then, we answer the most-searched problems first.'}</p>
<p class="disclaimer">General information, not personal financial, tax or legal advice. Page design based on the MIT-licensed murmur template by 8B.</p>
</div></section>
"""
    (OUT / "index.html").write_text(shell("NRI money problems, solved | NRI Finance Hub",
                                          "Real NRI money questions answered step by step with official sources.",
                                          f"{SITE}/solved/", body, preview), encoding="utf-8")
    conn.close()
    print(f"Wrote {len(published)} answer pages and the index to {OUT}"
          f" ({'public only' if public_only else 'preview, drafts included'})")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--public-only", action="store_true")
    ap.add_argument("--out", help="folder to write solved/ into (default: preview/)")
    a = ap.parse_args()
    build(a.public_only, a.out)
