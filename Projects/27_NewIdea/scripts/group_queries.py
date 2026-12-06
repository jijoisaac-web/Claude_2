"""Group Search Console queries into pain-point themes.

Usage: python group_queries.py <Queries.csv> <output.csv>
"""
import csv
import re
import sys
from collections import defaultdict

# Order matters: first matching theme wins.
THEMES = [
    ("Exchange-rate lookups (not a pain point)", r"^\+|exchange rate|\bxe\b"),
    ("Brand / site name", r"nri finance$|nri hub|financehug|nrifinancehub"),
    ("Questions asked in Hindi", r"[ऀ-ॿ]"),
    ("Returning to India: loans, FDs, car finance", r"return"),
    ("RNOR and tax residency status", r"rnor|residency|status calculator|nri status"),
    ("Mutual funds and SIPs as an NRI", r"mutual|\bsip\b|\bswp\b|\bmf\b|fund"),
    ("Capital gains and TDS (property, shares)", r"capital gain|ltcg|stcg|\btds\b|property sale|sale of"),
    ("Sending money to India", r"remit|send money|transfer"),
    ("Home loans and mortgages for NRIs", r"loan|mortgage|\bemi\b"),
    ("FCNR and NRI fixed deposits", r"fcnr|deposit|\bfd\b"),
    ("Income tax and DTAA", r"tax|dtaa|itr"),
    ("PAN, Aadhaar and KYC", r"pan\b|aadhaar|kyc"),
    ("Wills and estate planning", r"will\b|estate|succession|nominee|power of attorney"),
    ("NRE vs NRO accounts (which one, what they mean)", r"nre|nro|non.resident|nri account|nri and|nri vs|nri or"),
    ("Education planning", r"education|school|college"),
    ("Property buying and returns", r"property|real estate|house|home"),
]


def theme_for(query: str) -> str:
    q = query.lower()
    for name, pattern in THEMES:
        if re.search(pattern, q):
            return name
    return "Other"


def main() -> None:
    src, out = sys.argv[1], sys.argv[2]
    rows = list(csv.DictReader(open(src, encoding="utf-8")))
    groups = defaultdict(lambda: {"queries": [], "impr": 0, "clicks": 0, "pos_x_impr": 0.0})
    for r in rows:
        q = r["Top queries"]
        impr = int(r["Impressions"])
        g = groups[theme_for(q)]
        g["queries"].append((impr, q, float(r["Position"])))
        g["impr"] += impr
        g["clicks"] += int(r["Clicks"])
        g["pos_x_impr"] += float(r["Position"]) * impr

    ranked = sorted(groups.items(), key=lambda kv: -kv[1]["impr"])
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["theme", "queries", "impressions", "clicks", "avg_position", "top_queries"])
        for name, g in ranked:
            g["queries"].sort(reverse=True)
            avg = g["pos_x_impr"] / g["impr"] if g["impr"] else 0
            top = "; ".join(q for _, q, _ in g["queries"][:8])
            w.writerow([name, len(g["queries"]), g["impr"], g["clicks"], round(avg, 1), top])

    out_stream = sys.stdout.buffer
    for name, g in ranked:
        avg = g["pos_x_impr"] / g["impr"] if g["impr"] else 0
        line = f"\n## {name} | {len(g['queries'])} queries | {g['impr']} impr | {g['clicks']} clicks | avg pos {avg:.1f}\n"
        out_stream.write(line.encode("utf-8"))
        for impr, q, pos in g["queries"][:15]:
            out_stream.write(f"   {impr:>4}  pos {pos:>5.1f}  {q}\n".encode("utf-8"))


if __name__ == "__main__":
    main()
