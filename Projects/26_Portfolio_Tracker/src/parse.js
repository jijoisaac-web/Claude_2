// Parsers for the tabs of the "Finance" Google Sheet. Columns are located by header text
// (case-insensitive regex), not fixed letters, so moving/adding columns doesn't break things.

// ---------- value helpers ----------

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (!s || /^#/.test(s)) return null; // #NUM!, #N/A ...
  const pct = s.endsWith('%');
  const neg = /^\(.*\)$/.test(s) || /^[^\d]*-/.test(s); // "-800", "-₹800", "₹-800", "(800)"
  s = s.replace(/[^\d.]/g, '');
  if (!s) return null;
  let n = parseFloat(s);
  if (!Number.isFinite(n)) return null;
  if (neg) n = -n;
  return pct ? n / 100 : n;
}

const str = (v) => (v === null || v === undefined ? '' : String(v).trim());

/** Parses "2026-12-05 09:09:58", "05/12/2026" (dd/mm/yyyy), or a Sheets serial number. */
export function parseDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86400000));
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
  return null;
}

const isoDay = (d) => d.toISOString().slice(0, 10);
const monthKey = (d) => d.toISOString().slice(0, 7);

// ---------- header helpers ----------

const norm = (h) => str(h).toLowerCase().replace(/\s+/g, ' ');

/** Index of the first row whose cells match every regex in `patterns`. */
export function findHeaderRow(rows, patterns, maxScan = 15) {
  for (let i = 0; i < Math.min(rows.length, maxScan); i++) {
    const cells = (rows[i] || []).map(norm);
    if (patterns.every((p) => cells.some((c) => p.test(c)))) return i;
  }
  return -1;
}

/** Column index of the first header matching any of the regexes (skipping `exclude` indexes). */
export function col(headers, regexes, exclude = []) {
  const hs = headers.map(norm);
  for (const re of [].concat(regexes)) {
    const i = hs.findIndex((h, idx) => !exclude.includes(idx) && re.test(h));
    if (i >= 0) return i;
  }
  return -1;
}

const cell = (row, i) => (i >= 0 ? row[i] : undefined);

// ---------- History_Log_2: daily net-worth snapshot by asset class ----------

export function parseNetWorthHistory(rows) {
  const hi = findHeaderRow(rows, [/^time/]);
  if (hi < 0) return { assets: [], points: [] };
  const headers = rows[hi];
  const iTime = col(headers, [/^time/]);
  const iGrand = col(headers, [/^grand/]);
  const assetIdx = headers
    .map((h, i) => ({ name: str(h), i }))
    .filter(({ name, i }) => name && i !== iTime && i !== iGrand);

  const points = [];
  for (const r of rows.slice(hi + 1)) {
    const d = parseDate(cell(r, iTime));
    if (!d) continue;
    const parts = {};
    let sum = 0;
    for (const { name, i } of assetIdx) {
      const v = num(r[i]) ?? 0;
      parts[name] = v;
      sum += v;
    }
    const total = num(cell(r, iGrand)) ?? sum;
    points.push({ date: isoDay(d), total, parts });
  }
  // One point per day (keep the latest timestamp of that day), oldest first.
  const byDay = new Map();
  for (const p of points) if (!byDay.has(p.date)) byDay.set(p.date, p);
  const sorted = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { assets: assetIdx.map((a) => a.name), points: sorted };
}

// ---------- Equity: per-stock holdings ----------

/** "LargeCap" / "large cap" / "Large-Cap" -> "Large Cap" */
function normCap(s) {
  const m = s.match(/^(large|mid|small|micro)\s*-?\s*cap/i);
  if (m) return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + ' Cap';
  return s || 'Unclassified';
}

export function parseEquity(rows) {
  const hi = findHeaderRow(rows, [/^ticker/, /^ltp|^cmp/]);
  if (hi < 0) return [];
  const h = rows[hi];
  const c = {
    name: 0,
    ticker: col(h, [/^ticker/]),
    qty: col(h, [/^quan/, /^qty/]),
    avg: col(h, [/^avg/]),
    invested: col(h, [/^inve/]),
    ltp: col(h, [/^ltp/, /^cmp/]),
    current: col(h, [/^curr/]),
    dividend: col(h, [/^divi/]),
    pnl: col(h, [/^final/, /^net/, /^prof/]),
    cagr: col(h, [/^cagr/]),
    years: col(h, [/^year/]),
    sector: col(h, [/^sector/]),
    mcap: col(h, [/^mark/, /cap/]),
  };
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const ticker = str(cell(r, c.ticker));
    const qty = num(cell(r, c.qty)) ?? 0;
    if (!ticker || qty <= 0) continue;
    // Only Indian listings: foreign tickers (e.g. NYSE:DELL) are in another currency and are
    // tracked separately in the net-worth log.
    const exch = ticker.includes(':') ? ticker.split(':')[0].toUpperCase() : 'NSE';
    if (!['NSE', 'BOM', 'BSE'].includes(exch)) continue;
    const avg = num(cell(r, c.avg)) ?? 0;
    const ltp = num(cell(r, c.ltp)) ?? 0;
    const invested = num(cell(r, c.invested)) ?? qty * avg;
    const current = num(cell(r, c.current)) ?? qty * ltp;
    const pnl = num(cell(r, c.pnl)) ?? current - invested;
    out.push({
      name: str(cell(r, c.name)) || ticker,
      ticker: ticker.replace(/^NSE:|^BOM:/i, ''),
      qty,
      avg,
      ltp,
      invested,
      current,
      dividend: num(cell(r, c.dividend)) ?? 0,
      pnl,
      pnlPct: invested ? pnl / invested : 0,
      cagr: num(cell(r, c.cagr)),
      years: num(cell(r, c.years)),
      sector: str(cell(r, c.sector)) || null,
      mcap: normCap(str(cell(r, c.mcap))),
    });
  }
  return out;
}

// ---------- MutualFund: one row per fund (first block of the tab only) ----------

const cleanText = (v) => (/^#/.test(str(v)) ? '' : str(v)); // drop "#REF!", "#N/A" ...

export function parseMutualFunds(rows) {
  const hi = findHeaderRow(rows, [/^name$/, /^units/, /^liquidate|^evaluation|^valu|^current/]);
  if (hi < 0) return [];
  const h = rows[hi];
  const c = {
    start: col(h, [/^start/, /date/]),
    house: col(h, [/^fund ?house/, /^amc/]),
    plan: col(h, [/^plan/]),
    name: col(h, [/^name$/, /^fund/, /^scheme/]),
    nav: col(h, [/^nav/]),
    sip: col(h, [/^sip/]),
    invested: col(h, [/^investment/, /^invested/]),
    units: col(h, [/^units/]),
    value: col(h, [/^liquidate/, /^evaluation/, /^valu/, /^current/]),
    pnl: col(h, [/^profit/]),
    days: col(h, [/^days/]),
    cagr: col(h, [/^cagr/]),
    ltcg: col(h, [/^ltcg$/]),
    tax: col(h, [/^total tax/]),
  };
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const name = str(cell(r, c.name));
    if (!name) break; // the block ends at its totals row; later blocks (PRS, EPF) use other currencies
    const units = num(cell(r, c.units)) ?? 0;
    const invested = num(cell(r, c.invested)) ?? 0;
    if (units <= 0 && invested <= 0) continue; // fully redeemed
    const navRaw = num(cell(r, c.nav));
    let value = num(cell(r, c.value));
    const priceMissing = value === null || (value === 0 && units > 0);
    if (priceMissing) value = invested; // keep totals sane; flagged in the UI
    const d = parseDate(cell(r, c.start));
    const days = num(cell(r, c.days)) ?? (d ? Math.floor((Date.now() - d.getTime()) / 86400000) : null);
    const ltcgRaw = cell(r, c.ltcg);
    out.push({
      fund: name,
      house: str(cell(r, c.house)),
      plan: str(cell(r, c.plan)),
      date: d ? isoDay(d) : null,
      sip: num(cell(r, c.sip)) === 1,
      units,
      nav: navRaw,
      invested,
      value,
      pnl: priceMissing ? 0 : num(cell(r, c.pnl)) ?? value - invested,
      cagr: priceMissing ? null : num(cell(r, c.cagr)),
      days,
      ltcg: ltcgRaw === undefined || ltcgRaw === '' ? (days ?? 0) > 365 : num(ltcgRaw) === 1,
      estTax: num(cell(r, c.tax)) ?? 0,
      priceMissing,
    });
  }
  return out;
}

// ---------- TRacker: watchlist with buy zones & targets ----------
// The tab holds two tables: the main one (Bull/Base/Bear, numeric "Upside %") and an older one
// whose columns are shifted (two targets, P/E, ROCE, growth, signal, action). Rows of the older
// layout are recognised by a text value in the "Upside %" column. Duplicate symbols keep the first.

export function parseWatchlist(rows) {
  const hi = findHeaderRow(rows, [/^cmp/, /^bull/]);
  if (hi < 0) return [];
  const h = rows[hi];
  const iBuyLow = col(h, [/^buy low/]);
  const c = {
    name: col(h, [/^stoc/, /^name/, /^company/]),
    symbol: col(h, [/^nse/, /^symbol/, /^ticker/]),
    cmp: col(h, [/^cmp/, /^ltp/]),
    buyLow: iBuyLow,
    buyHigh: col(h, [/^buy high/, /^buy/], [iBuyLow]),
    bull: col(h, [/^bull/]),
    base: col(h, [/^base/]),
    bear: col(h, [/^bear/]),
    pe: col(h, [/p\/e/, /^pe$/]),
    growth: col(h, [/^grow/]),
    status: col(h, [/^status/]),
    upside: col(h, [/^upside/]),
    roce: col(h, [/^roce/]),
  };
  const out = [];
  const seen = new Set();
  for (const r of rows.slice(hi + 1)) {
    const cmp = num(cell(r, c.cmp));
    const name = str(cell(r, c.name)) || str(cell(r, c.symbol));
    if (!name || cmp === null) continue;
    const symbol = str(cell(r, c.symbol)).toUpperCase();
    const key = symbol || name.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const upsideCell = cell(r, c.upside);
    const legacy = c.upside >= 0 && typeof upsideCell === 'string' && upsideCell !== '' && num(upsideCell) === null;
    const item = {
      name,
      symbol,
      cmp,
      buyLow: num(cell(r, c.buyLow)),
      buyHigh: num(cell(r, c.buyHigh)),
      bull: num(cell(r, c.bull)),
      base: num(cell(r, c.base)),
      bear: num(cell(r, c.bear)),
      pe: num(cell(r, c.pe)),
      growth: num(cell(r, c.growth)),
      roce: num(cell(r, c.roce)),
      sheetStatus: cleanText(cell(r, c.status)),
      legacyLayout: legacy,
    };
    if (legacy) {
      // Older table: [.., Buy Low, Buy High, Target 1, Target 2, P/E, ROCE, Growth, Signal, Action]
      const t1 = num(cell(r, c.bull));
      const t2 = num(cell(r, c.base));
      item.base = t1 !== null && t2 !== null ? Math.min(t1, t2) : t1 ?? t2;
      item.bull = t1 !== null && t2 !== null ? Math.max(t1, t2) : null;
      item.bear = null;
      item.pe = num(cell(r, c.bear));
      item.roce = num(cell(r, c.pe));
      item.growth = num(cell(r, c.growth));
      item.sheetStatus = [cleanText(cell(r, c.status)), cleanText(upsideCell)].filter(Boolean).join(' / ');
    }
    out.push(item);
  }
  return out;
}

// ---------- Bank transactions (BankDataINR, MYR_Track) ----------

export function parseTransactions(rows, currency) {
  const hi = findHeaderRow(rows, [/^debit/, /^credit/]);
  if (hi < 0) return [];
  const h = rows[hi];
  const c = {
    date: col(h, [/^date$/, /^date/]),
    desc: col(h, [/^desc/]),
    category: col(h, [/^cate/]),
    account: col(h, [/^account/]),
    debit: col(h, [/^debit/]),
    credit: col(h, [/^credit/]),
  };
  const out = [];
  for (const r of rows.slice(hi + 1)) {
    const d = parseDate(cell(r, c.date));
    if (!d) continue;
    const debit = Math.abs(num(cell(r, c.debit)) ?? 0);
    const credit = Math.abs(num(cell(r, c.credit)) ?? 0);
    if (!debit && !credit) continue;
    out.push({
      date: isoDay(d),
      month: monthKey(d),
      category: str(cell(r, c.category)) || 'Uncategorised',
      account: str(cell(r, c.account)),
      debit,
      credit,
      currency,
    });
  }
  return out;
}
