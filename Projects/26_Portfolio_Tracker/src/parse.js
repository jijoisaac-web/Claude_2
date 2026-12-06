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
  // 19-DEC-2023, 19 Dec 2023, Dec 19, 2023 (CAS reports and Sheets' long formats)
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{4})/);
  if (m && MON.includes(m[2].toLowerCase())) return new Date(Date.UTC(+m[3], MON.indexOf(m[2].toLowerCase()), +m[1]));
  m = s.match(/^([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})/);
  if (m && MON.includes(m[1].toLowerCase())) return new Date(Date.UTC(+m[3], MON.indexOf(m[1].toLowerCase()), +m[2]));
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
  if (hi < 0) return { assets: [], points: [], glitches: [] };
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

  // Drop one-day glitches (e.g. a snapshot taken while price lookups failed): a total that is
  // < 75% or > 133% of BOTH neighbours is not a real market move.
  const glitches = [];
  const clean = sorted.filter((p, i) => {
    const a = sorted[i - 1];
    const b = sorted[i + 1];
    if (!a || !b) return true;
    const bad = p.total < 0.75 * Math.min(a.total, b.total) || p.total > 1.33 * Math.max(a.total, b.total);
    if (bad) glitches.push(p.date);
    return !bad;
  });
  return { assets: assetIdx.map((a) => a.name), points: clean, glitches };
}

// ---------- Equity: per-stock holdings ----------

/** "LargeCap" / "large cap" / "Large-Cap" -> "Large Cap" */
function normCap(s) {
  const m = s.match(/^(large|mid|small|micro)\s*-?\s*cap/i);
  if (m) return m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + ' Cap';
  return s || 'Unclassified';
}

const US_EXCHANGES = new Set(['NYSE', 'NASDAQ', 'NYSEARCA', 'NYSEAMERICAN', 'AMEX']);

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
    // Indian listings are in INR; US listings (e.g. NYSE:DELL) are kept in USD here and
    // converted to INR by the Worker at today's rate.
    const exch = ticker.includes(':') ? ticker.split(':')[0].toUpperCase() : 'NSE';
    const currency = ['NSE', 'BOM', 'BSE'].includes(exch) ? 'INR' : US_EXCHANGES.has(exch) ? 'USD' : null;
    if (!currency) continue;
    const avg = num(cell(r, c.avg)) ?? 0;
    const ltp = num(cell(r, c.ltp)) ?? 0;
    const invested = num(cell(r, c.invested)) ?? qty * avg;
    const current = num(cell(r, c.current)) ?? qty * ltp;
    // The US block's own columns are laid out differently, so compute its P/L rather than trust a column.
    const pnl = currency === 'INR' ? num(cell(r, c.pnl)) ?? current - invested : current - invested;
    const rawName = str(cell(r, c.name));
    out.push({
      name: rawName ? (currency === 'INR' ? rawName : titleIfCaps(rawName)) : ticker.split(':').pop(),
      ticker: ticker.split(':').pop(),
      exchange: exch,
      currency,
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
      mcap: currency === 'INR' ? normCap(str(cell(r, c.mcap))) : 'US stock',
    });
  }
  return out;
}

// ---------- MutualFund tab: Indian MFs, then PRS and EPF blocks (MYR) ----------
// Each block = header row, one row per holding, then totals. Non-INR blocks have two totals rows
// (native currency, then INR), which gives the conversion rate the sheet uses.

const isMfHeader = (r) => {
  const cells = (r || []).map(norm);
  return cells.some((c) => /^name$/.test(c)) && cells.some((c) => /^units/.test(c));
};

/** "PUBLIC MUTUAL(JIJO)" -> "Jijo";  "KWSP - Ansa Mathew | Malaysia EPF" -> "Ansa Mathew" */
function holderOf(house, name) {
  const m = house.match(/\(([^)]+)\)/) || name.match(/-\s*([^|]+?)\s*\|/);
  if (!m) return '';
  return m[1].trim().toLowerCase().replace(/\b\w/g, (ch) => ch.toUpperCase());
}

const ACRONYMS = new Set(['HDFC', 'SBI', 'ICICI', 'UTI', 'DSP', 'IDFC', 'LIC', 'HSBC', 'PGIM', 'KWSP', 'EPF', 'PRS', 'ELSS', 'ETF']);
const titleIfCaps = (t) =>
  t === t.toUpperCase() ? t.split(' ').map((w) => (ACRONYMS.has(w) ? w : w.charAt(0) + w.slice(1).toLowerCase())).join(' ') : t;

/** "NIPPON INDIA LARGE CAP FUND - DIRECT GROWTH PLAN" -> "Nippon India Large Cap" */
export function shortFundName(name) {
  let n = name.replace(/^\d+\s+/, '').replace(/\s*\|.*$/, '');
  n = n.split(/\s+fund\b|\s+-\s+direct|\s+direct\b|\s+scheme\b/i)[0].trim();
  return titleIfCaps(n || name);
}

/** "AXIS MUTUAL FUND " -> "Axis";  "Quant FUND" -> "Quant";  "PUBLIC MUTUAL(JIJO)" -> "Public Mutual" */
export function shortHouse(house) {
  const h = house.replace(/\(.*?\)/g, '').replace(/\s*(mutual\s+)?fund\s*$/i, '').trim();
  return titleIfCaps(h) || house.trim();
}

/** Fund category from its name, for overlap and allocation analysis. */
export function fundCategory(name) {
  const n = name.toLowerCase();
  if (/small ?cap/.test(n)) return 'Small Cap';
  if (/mid ?cap|emerging equity/.test(n)) return 'Mid Cap';
  if (/large ?(&|and) ?mid/.test(n)) return 'Large & Mid Cap';
  if (/large ?cap|bluechip|blue chip|nifty 50|sensex|top 100/.test(n)) return 'Large Cap';
  if (/flexi ?cap/.test(n)) return 'Flexi Cap';
  if (/multi ?cap/.test(n)) return 'Multi Cap';
  if (/multi ?asset/.test(n)) return 'Multi Asset';
  if (/elss|tax ?saver/.test(n)) return 'ELSS';
  if (/hybrid|balanced|advantage/.test(n)) return 'Hybrid';
  if (/value|contra/.test(n)) return 'Value / Contra';
  if (/focused/.test(n)) return 'Focused';
  if (/index|etf|nifty/.test(n)) return 'Index';
  if (/debt|liquid|bond|gilt/.test(n)) return 'Debt';
  if (/active/.test(n)) return 'Multi Cap';
  return 'Other';
}

function parseBlock(rows, hi) {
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
    avgNav: col(h, [/^avg/]),
    days: col(h, [/^days/]),
    cagr: col(h, [/^cagr/]),
    ltcg: col(h, [/^ltcg$/]),
    tax: col(h, [/^total tax/]),
  };
  const items = [];
  let i = hi + 1;
  for (; i < rows.length; i++) {
    const r = rows[i] || [];
    const name = str(cell(r, c.name));
    if (!name) break;
    const units = num(cell(r, c.units)) ?? 0;
    const invested = num(cell(r, c.invested)) ?? 0;
    let value = num(cell(r, c.value));
    const plan = str(cell(r, c.plan));
    const isEpf = /epf/i.test(plan);
    const priceMissing = !isEpf && (value === null || (value === 0 && units > 0));
    if (priceMissing) value = invested;
    const d = parseDate(cell(r, c.start));
    const days = num(cell(r, c.days)) ?? (d ? Math.floor((Date.now() - d.getTime()) / 86400000) : null);
    const ltcgRaw = cell(r, c.ltcg);
    const house = str(cell(r, c.house));
    items.push({
      fund: name,
      short: shortFundName(name),
      house: shortHouse(house),
      plan,
      holder: holderOf(house, name),
      date: d ? isoDay(d) : null,
      sip: (num(cell(r, c.sip)) ?? 0) > 0,
      sipAmount: num(cell(r, c.sip)) ?? 0,
      units,
      nav: num(cell(r, c.nav)),
      avgNav: num(cell(r, c.avgNav)),
      invested,
      value: value ?? 0,
      pnl: priceMissing ? 0 : num(cell(r, c.pnl)) ?? (value ?? 0) - invested,
      cagr: priceMissing ? null : num(cell(r, c.cagr)),
      days,
      ltcg: ltcgRaw === undefined || ltcgRaw === '' ? (days ?? 0) > 365 : num(ltcgRaw) === 1,
      estTax: num(cell(r, c.tax)) ?? 0,
      priceMissing,
    });
  }
  // Totals rows (no name) directly below the block
  const totals = [];
  for (; i < rows.length && totals.length < 2; i++) {
    const r = rows[i] || [];
    if (str(cell(r, c.name)) || !r.some((x) => num(x) !== null)) break;
    totals.push({ invested: num(cell(r, c.invested)), value: num(cell(r, c.value)) });
  }
  let fx = 1;
  if (totals.length === 2) {
    const [a, b] = totals;
    if (a.value && b.value) fx = b.value / a.value;
    else if (a.invested && b.invested) fx = b.invested / a.invested;
  }
  return { items, fx, end: i };
}

export function parseMutualFundTab(rows) {
  const funds = [];
  const retirement = [];
  for (let i = 0; i < rows.length; i++) {
    if (!isMfHeader(rows[i])) continue;
    const { items, fx, end } = parseBlock(rows, i);
    const currency = Math.abs(fx - 1) < 0.01 ? 'INR' : 'MYR';
    for (const it of items) {
      const kind = /epf/i.test(it.plan) ? 'EPF' : /prs/i.test(it.plan) ? 'PRS' : currency === 'INR' ? 'MF' : 'Other';
      const row = { ...it, kind, currency, fx, investedINR: it.invested * fx, valueINR: it.value * fx };
      if (kind === 'MF') {
        if (it.units <= 0 && it.invested <= 0) continue; // fully redeemed
        funds.push({ ...row, category: fundCategory(it.fund) });
      } else retirement.push(row);
    }
    i = end - 1;
  }
  return { funds, retirement };
}

// ---------- Bank transactions (BankDataINR) ----------

// Uncategorised bank lines that are clearly mutual-fund purchases (BillDesk payments to an AMC)
// or dividends get a category, so they don't inflate spend or sit in "Uncategorized".
const MF_DESC = /MUTUAL ?FUND|BILLDK\w*(MUT|PPFAS|PARAG|QUANT|KOTAKMAHINDRA|AXISAMC|MIRAE|ICICIPRU|SBIMF|HDFCMF|UTIMF|DSPMF)/i;
const DIV_DESC = /\b(EQ|FINAL|INTERIM|INT) DIV\b|\bDIVIDEND\b/i;
export function autoCategory(category, description, debit, credit) {
  if (category && !/^uncategori[sz]ed$/i.test(category)) return category;
  if (debit && MF_DESC.test(description)) return 'Mutual Fund';
  if (credit && !debit && DIV_DESC.test(description)) return 'Dividend';
  return category || 'Uncategorised';
}

export function parseTransactions(rows, currency = 'INR') {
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
      description: str(cell(r, c.desc)),
      category: autoCategory(str(cell(r, c.category)), str(cell(r, c.desc)), debit, credit),
      account: str(cell(r, c.account)),
      debit,
      credit,
      currency,
    });
  }
  return out;
}
