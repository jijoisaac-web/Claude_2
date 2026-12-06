// What your mutual funds own: latest monthly portfolio disclosures (compiled from AMC filings by
// TigZig, covering 24 large equity funds), fetched by the browser. The whole file is downloaded,
// so nothing about which funds you hold is sent. The processed result is kept in localStorage
// and refreshed only when the file changes (it is updated monthly).

import { matchName } from './match.js';

export const HOLDINGS_URL = 'https://api.tigzig.com/downloads/mf_portfolio_holdings.csv';
const CACHE_KEY = 'mfHoldings:v1';
const RECHECK_MS = 12 * 3600 * 1000;

/** RFC 4180 CSV -> rows of strings (quoted fields, doubled quotes, commas and newlines inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { f += '"'; i++; } else q = false;
      } else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(f); f = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else f += ch;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

const titleCase = (s) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** CSV text -> [{code, name, category, month, holdings:[{isin, name, symbol, pct, group}]}], latest month per fund. */
export function latestHoldings(text) {
  const rows = parseCsv(text);
  const h = rows[0];
  const ix = (n) => h.indexOf(n);
  const c = {
    code: ix('fund_code'), name: ix('fund_name'), cat: ix('fund_category'), month: ix('month_end'), isin: ix('isin'),
    sec: ix('security_name'), filed: ix('instrument_name_as_filed'), sym: ix('nse_symbol'), pct: ix('pct_of_fund'), group: ix('asset_group'),
  };
  if (c.code < 0 || c.pct < 0 || c.month < 0) throw new Error('Unexpected holdings file format.');
  const latest = new Map();
  for (const r of rows.slice(1)) {
    const code = r[c.code];
    if (!code) continue;
    const m = r[c.month];
    if (!latest.has(code) || m > latest.get(code)) latest.set(code, m);
  }
  const funds = new Map();
  for (const r of rows.slice(1)) {
    const code = r[c.code];
    if (!code || r[c.month] !== latest.get(code)) continue;
    const f = funds.get(code) || { code, name: r[c.name], category: r[c.cat], month: r[c.month], holdings: [] };
    const pct = Number(r[c.pct]);
    if (Number.isFinite(pct) && pct !== 0) {
      f.holdings.push({
        isin: r[c.isin] || r[c.filed] || r[c.sec],
        name: (r[c.filed] && r[c.filed].length < 60 ? r[c.filed] : titleCase(r[c.sec] || '')).replace(/\s+/g, ' ').trim(),
        symbol: r[c.sym] || null,
        pct: pct / 100,
        group: r[c.group] || 'Others',
      });
    }
    funds.set(code, f);
  }
  for (const f of funds.values()) f.holdings.sort((a, b) => b.pct - a.pct);
  return [...funds.values()];
}

/** Cached download. Returns {funds, month, fetchedAt, source}. */
export async function loadHoldings({ force = false } = {}) {
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch { cached = null; }
  if (cached && !force && Date.now() - cached.fetchedAt < RECHECK_MS) return cached;
  if (cached && !force) {
    // Cheap check: re-download only when the monthly file has changed.
    const head = await fetch(HOLDINGS_URL, { method: 'HEAD' }).catch(() => null);
    if (head?.ok && head.headers.get('last-modified') === cached.lastModified) {
      cached.fetchedAt = Date.now();
      localStorage.setItem(CACHE_KEY, JSON.stringify(cached));
      return cached;
    }
  }
  const res = await fetch(HOLDINGS_URL);
  if (!res.ok) {
    if (cached) return cached;
    throw new Error(`holdings file returned ${res.status}`);
  }
  const funds = latestHoldings(await res.text());
  const data = { funds, lastModified: res.headers.get('last-modified'), fetchedAt: Date.now() };
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(data)); } catch { /* storage full: use without caching */ }
  return data;
}

const EQUITY = new Set(['Equity', 'Foreign stocks']);

/**
 * mine: [{short, fund, value}] your funds at live value. direct: [{symbol, name, value, kind}] stocks
 * and RSUs you hold directly. Returns per-fund breakdowns, pairwise overlap and look-through exposure.
 */
export function analyseHoldings(data, mine, direct = []) {
  const covered = [];
  const missing = [];
  for (const m of mine) {
    const f = matchName(m.fund || m.short, data.funds, (x) => x.name) || matchName(m.short, data.funds, (x) => x.name);
    if (!f) { missing.push(m); continue; }
    const groups = {};
    for (const x of f.holdings) groups[x.group] = (groups[x.group] || 0) + x.pct;
    const eq = f.holdings.filter((x) => EQUITY.has(x.group));
    covered.push({
      ...m,
      code: f.code,
      sourceName: f.name,
      month: f.month,
      groups,
      equityPct: eq.reduce((a, x) => a + x.pct, 0),
      stocks: eq.length,
      top10Pct: eq.slice(0, 10).reduce((a, x) => a + x.pct, 0),
      top: eq.slice(0, 10),
      weights: new Map(eq.map((x) => [x.isin, x.pct])),
      holdings: eq,
    });
  }

  // Overlap of two funds = sum over shared stocks of the smaller weight (0-100%).
  const n = covered.length;
  const overlap = Array.from({ length: n }, () => Array(n).fill(null));
  const pairs = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      let o = 0;
      let shared = 0;
      for (const [isin, w] of covered[i].weights) {
        const w2 = covered[j].weights.get(isin);
        if (w2) { o += Math.min(w, w2); shared++; }
      }
      overlap[i][j] = o;
      if (i < j) pairs.push({ a: covered[i].short, b: covered[j].short, overlap: o, shared });
    }
  }
  pairs.sort((x, y) => y.overlap - x.overlap);

  // Look-through: your money in each company across funds, plus what you hold directly.
  const stocks = new Map();
  for (const f of covered) {
    for (const x of f.holdings) {
      const s = stocks.get(x.isin) || { isin: x.isin, name: x.name, symbol: x.symbol, viaMf: 0, direct: 0, funds: [] };
      s.viaMf += f.value * x.pct;
      s.funds.push({ short: f.short, pct: x.pct });
      stocks.set(x.isin, s);
    }
  }
  const norm = (s) => (s || '').toLowerCase().replace(/\b(limited|ltd|inc|technologies|corporation)\b|[^a-z0-9]/g, '');
  for (const d of direct) {
    let s = [...stocks.values()].find((x) => (d.symbol && x.symbol === d.symbol) || (norm(x.name) && norm(x.name) === norm(d.name)));
    if (!s) {
      s = { isin: `direct:${d.symbol || d.name}`, name: d.name, symbol: d.symbol, viaMf: 0, direct: 0, funds: [] };
      stocks.set(s.isin, s);
    }
    s.direct += d.value;
    s.kind = d.kind;
  }
  const lookThrough = [...stocks.values()].map((s) => ({ ...s, total: s.viaMf + s.direct })).sort((a, b) => b.total - a.total);
  const coveredValue = covered.reduce((a, f) => a + f.value, 0);
  const directValue = direct.reduce((a, d) => a + d.value, 0);

  return {
    covered: covered.map(({ weights, holdings, ...rest }) => rest),
    missing,
    overlap,
    pairs,
    lookThrough,
    coveredValue,
    directValue,
    month: covered.map((f) => f.month).sort().at(-1) || null,
    uniqueStocks: new Set(covered.flatMap((f) => [...f.weights.keys()])).size,
    common: lookThrough.filter((s) => s.funds.length >= Math.min(3, Math.max(2, n))).slice(0, 15),
  };
}
