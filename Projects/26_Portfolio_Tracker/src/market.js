// Live market data that the sheet doesn't have:
//  - mutual-fund NAV history from mfapi.in (free, no key; AMFI data)
//  - MYR -> INR rate from Frankfurter (free, no key; ECB data)
// Everything here is best-effort: a failure adds a warning and the dashboard still loads.

const MFAPI = 'https://api.mfapi.in/mf';
const FX_URL = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR,MYR';
const DAY = 86400000;
const YEAR = 365.25 * DAY;
const NAV_TTL = 6 * 3600 * 1000;
const MATCH_TTL = 7 * 24 * 3600 * 1000;

// Direct-plan index funds used as each category's benchmark (long NAV histories).
export const BENCHMARKS = {
  large: { code: 120716, name: 'Nifty 50' }, // UTI Nifty 50 Index Fund
  mid: { code: 147622, name: 'Nifty Midcap 150' }, // Motilal Oswal Nifty Midcap 150 Index Fund
  small: { code: 147623, name: 'Nifty Smallcap 250' }, // Motilal Oswal Nifty Smallcap 250 Index Fund
  broad: { code: 147625, name: 'Nifty 500' }, // Motilal Oswal Nifty 500 Index Fund
};

export function benchmarkKey(category = '') {
  const c = category.toLowerCase();
  if (/hybrid|debt|multi asset|arbitrage|liquid|gold/.test(c)) return null;
  if (/large & mid|large and mid/.test(c)) return 'broad';
  if (/large cap/.test(c)) return 'large';
  if (/mid cap/.test(c)) return 'mid';
  if (/small cap/.test(c)) return 'small';
  if (/equity|flexi|multi cap|focused|elss|value|contra/.test(c)) return 'broad';
  return null;
}

// ---------- scheme matching ----------

const STOP = new Set(['fund', 'direct', 'plan', 'growth', 'option', 'regular', 'the', 'scheme', 'mutual']);
const norm = (s) => s.toLowerCase().replace(/(multi|mid|small|large|flexi)cap/g, '$1 cap').replace(/&/g, ' and ').replace(/[^a-z0-9 ]/g, ' ');
const tokens = (s) => norm(s).split(/\s+/).filter((t) => t && !STOP.has(t));
const rawTokens = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((t) => t && !STOP.has(t));

/** Picks the Direct-Growth scheme whose name best matches the sheet's fund name. */
export function pickScheme(fundName, candidates) {
  const key = [...new Set(tokens(fundName))];
  let best = null;
  for (const c of candidates) {
    if (!/direct/i.test(c.schemeName) || !/growth/i.test(c.schemeName)) continue;
    if (/idcw|dividend|bonus|segregated|institutional/i.test(c.schemeName)) continue;
    const ct = new Set(tokens(c.schemeName));
    const score = key.filter((t) => ct.has(t)).length * 2 - [...ct].filter((t) => !key.includes(t)).length;
    if (!best || score > best.score) best = { code: c.schemeCode, name: c.schemeName, score };
  }
  return best && best.score > 0 ? best : null;
}

// ---------- NAV maths (series: [{t, nav}] oldest first) ----------

/** mfapi rows ({date:'dd-mm-yyyy', nav:'123.4'}, newest first) -> [{t, nav}] oldest first. */
export function parseNavRows(rows = []) {
  const out = [];
  for (const r of rows) {
    const [d, m, y] = String(r.date).split('-').map(Number);
    const nav = Number(r.nav);
    if (!y || !(nav > 0)) continue;
    out.push({ t: Date.UTC(y, m - 1, d), nav });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** NAV on or before t (falls back to the first point if t is before the series, within 10 days). */
export function navOn(series, t) {
  if (!series.length || t < series[0].t - 10 * DAY) return null;
  let lo = 0;
  let hi = series.length - 1;
  if (t <= series[0].t) return series[0];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (series[mid].t <= t) lo = mid; else hi = mid - 1;
  }
  return series[lo];
}

const cagr = (from, to, years) => (from > 0 && years > 0 ? Math.pow(to / from, 1 / years) - 1 : null);

/** Point-to-point annualised return over the last `years` (null if history is too short). */
export function trailingReturn(series, years) {
  const last = series.at(-1);
  if (!last) return null;
  const start = navOn(series, last.t - years * YEAR);
  if (!start || last.t - start.t < (years * YEAR) - 15 * DAY) return null;
  return years <= 1 ? last.nav / start.nav - 1 : cagr(start.nav, last.nav, years);
}

/** Return from date t to the latest NAV, plus the growth factor. */
export function returnSince(series, t) {
  const last = series.at(-1);
  const start = navOn(series, t);
  if (!last || !start) return null;
  const years = (last.t - t) / YEAR;
  return { factor: last.nav / start.nav, cagr: years >= 1 ? cagr(start.nav, last.nav, years) : null, years };
}

/** Worst peak-to-trough fall within the last `years`, and how far today's NAV is below its 1-year high. */
export function drawdowns(series, years = 3) {
  const last = series.at(-1);
  if (!last) return { maxDrawdown: null, fromHigh: null };
  const since = last.t - years * YEAR;
  let peak = 0;
  let maxDd = 0;
  let high1y = 0;
  for (const p of series) {
    if (p.t < since) continue;
    peak = Math.max(peak, p.nav);
    maxDd = Math.min(maxDd, p.nav / peak - 1);
    if (p.t >= last.t - YEAR) high1y = Math.max(high1y, p.nav);
  }
  return { maxDrawdown: maxDd, fromHigh: high1y ? last.nav / high1y - 1 : null };
}

// ---------- fetching (with per-isolate caches) ----------

const TIGZIG = 'https://api.tigzig.com/mf/v1';
const navCache = new Map(); // code -> { at, meta, series }
const matchCache = new Map(); // fund name -> { at, match }
let fxCache = null;

// One retry for timeouts and 5xx/429. Only successes are cached at the edge: a blanket
// cacheTtl would keep serving a failed response for hours.
async function getJson(url, ttlSeconds) {
  let last;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), cf: { cacheTtlByStatus: { '200-299': ttlSeconds, '300-599': 0 }, cacheEverything: true } });
      if (res.ok) return await res.json();
      last = new Error(`${new URL(url).host} returned ${res.status}`);
      if (res.status < 500 && res.status !== 429) break;
    } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw last;
}

/** Promise.all with at most `limit` tasks in flight (mfapi drops bursts). */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  }));
  return out;
}

async function matchScheme(fundName) {
  const hit = matchCache.get(fundName);
  if (hit && Date.now() - hit.at < MATCH_TTL) return hit.match;
  const queries = [...new Set([[...new Set(tokens(fundName))].join(' '), [...new Set(rawTokens(fundName))].join(' ')])];
  let failed = 0;
  const lists = await Promise.all(queries.map((q) => getJson(`${MFAPI}/search?q=${encodeURIComponent(q)}`, 86400).catch(() => { failed++; return []; })));
  if (failed === queries.length) {
    // mfapi search down or rate-limited: search TigZig's copy of the AMFI scheme list instead.
    const tz = await Promise.all(queries.map((q) => getJson(`${TIGZIG}/search?q=${encodeURIComponent(q)}&plan=direct&option=growth`, 86400)
      .then((j) => (j.results || []).map((r) => ({ schemeCode: r.scheme_code, schemeName: r.scheme_name })))
      .catch(() => null)));
    if (tz.every((x) => x === null)) throw new Error('scheme search unavailable');
    lists.splice(0, lists.length, ...tz.filter(Boolean));
    failed = 0;
  }
  const seen = new Map();
  for (const r of lists.flat()) seen.set(r.schemeCode, r);
  const match = pickScheme(fundName, [...seen.values()]);
  // Don't remember a miss caused by a failed search.
  if (match || !failed) matchCache.set(fundName, { at: Date.now(), match });
  return match;
}

async function getHistory(code, fromT) {
  const hit = navCache.get(code);
  if (hit && Date.now() - hit.at < NAV_TTL && hit.series[0]?.t <= fromT + 10 * DAY) return hit;
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const j = await getJson(`${MFAPI}/${code}?startDate=${iso(fromT - 15 * DAY)}&endDate=${iso(Date.now())}`, 21600);
  const entry = { at: Date.now(), meta: j.meta || {}, series: parseNavRows(j.data) };
  navCache.set(code, entry);
  return entry;
}

/** Today's USD->INR and MYR->INR (ECB reference rates). */
export async function getRates() {
  if (fxCache && Date.now() - fxCache.at < NAV_TTL) return fxCache.rates;
  const j = await getJson(FX_URL, 21600);
  const usdInr = j?.rates?.INR;
  const usdMyr = j?.rates?.MYR;
  if (!usdInr) throw new Error('no INR rate in response');
  const rates = { usdInr, myrInr: usdMyr ? usdInr / usdMyr : null, date: j.date, source: 'ECB via Frankfurter' };
  fxCache = { at: Date.now(), rates };
  return rates;
}

// ---------- return estimated from your average cost ----------

/**
 * The sheet's CAGR assumes everything was invested on the first-buy date, which understates
 * returns for funds topped up later. Instead, find the date when the fund's NAV last equalled
 * your average cost (units bought around then cost the same), choosing the crossing nearest
 * the middle of the holding period, and annualise from there. An estimate, not an XIRR.
 */
export function costDateReturn(series, f, now = Date.now()) {
  if (!series?.length || !(f.units > 0) || !(f.invested > 0)) return null;
  const avg = f.invested / f.units;
  const startT = toT(f.date);
  const from = Number.isFinite(startT) ? startT : series[0].t;
  const mid = from + (now - from) / 2;
  let best = null;
  for (let i = 1; i < series.length; i++) {
    const a = series[i - 1];
    const b = series[i];
    if (b.t < from) continue;
    if ((a.nav - avg) * (b.nav - avg) <= 0) {
      if (!best || Math.abs(b.t - mid) < Math.abs(best - mid)) best = b.t;
    }
  }
  const last = series.at(-1);
  if (best === null) {
    // Never crossed: if the NAV was above your cost throughout, the first-buy date is the best guess.
    if (series.find((p) => p.t >= from)?.nav >= avg) best = from; else return null;
  }
  const years = (last.t - best) / YEAR;
  if (years < 0.5) return null;
  return { date: new Date(best).toISOString().slice(0, 10), cagr: Math.pow(last.nav / avg, 1 / years) - 1 };
}

// ---------- the market block of the payload ----------

const toT = (iso) => (iso ? Date.parse(iso + 'T00:00:00Z') : NaN);

/**
 * funds: parsed MutualFund rows ({fund, short, date, units, nav, invested, value, sip}).
 * rates: from getRates() (or null). Returns { funds:[...], totals, benchmarks, fx, warnings }.
 */
/** Many schemes' NAV history in one TigZig call (fallback when mfapi fails or rate-limits). */
async function bulkHistories(codes, fromT) {
  if (!codes.length) return new Map();
  const since = new Date(fromT - 15 * DAY).toISOString().slice(0, 10);
  const j = await getJson(`${TIGZIG}/nav?schemes=${[...codes].sort().join(',')}&since=${since}`, 21600);
  const out = new Map();
  for (const sc of j.schemes || []) {
    const series = (sc.data || []).map((r) => ({ t: Date.parse(r.date + 'T00:00:00Z'), nav: Number(r.nav) })).filter((p) => Number.isFinite(p.t) && p.nav > 0).sort((a, b) => a.t - b.t);
    if (!series.length) continue;
    const entry = { at: Date.now(), meta: { scheme_name: sc.scheme_name }, series };
    navCache.set(Number(sc.scheme_code), entry);
    out.set(Number(sc.scheme_code), entry);
  }
  return out;
}

/**
 * kv (optional): a KV namespace used to remember fund -> scheme matches, so a fresh Worker
 * doesn't have to search mfapi for every fund again.
 */
export async function marketData(funds, rates = null, { kv = null } = {}) {
  const warnings = [];
  const held = funds.filter((f) => f.units > 0);
  const fiveYearsAgo = Date.now() - 5 * YEAR;
  const earliest = Math.min(fiveYearsAgo, ...held.map((f) => toT(f.date)).filter(Number.isFinite));

  const fx = rates?.myrInr ? { rate: rates.myrInr, date: rates.date, source: rates.source } : null;
  const errs = new Map();
  const saved = kv ? (await kv.get('schemeMatches', 'json').catch(() => null)) || {} : {};
  for (const [name, m] of Object.entries(saved)) if (!matchCache.has(name)) matchCache.set(name, { at: m.at, match: { code: m.code, name: m.name, score: 1 } });
  const matches = await mapLimit(held, 4, (f) => matchScheme(f.fund).catch((e) => { errs.set(f.short, e.message); return null; }));
  if (kv) {
    const next = { ...saved };
    held.forEach((f, i) => { if (matches[i] && saved[f.fund]?.code !== matches[i].code) next[f.fund] = { code: matches[i].code, name: matches[i].name, at: Date.now() }; });
    if (Object.keys(next).length !== Object.keys(saved).length || held.some((f, i) => matches[i] && saved[f.fund]?.code !== matches[i].code)) await kv.put('schemeMatches', JSON.stringify(next)).catch(() => {});
  }
  const histories = await mapLimit(held, 4, (f, i) => (matches[i] ? getHistory(matches[i].code, earliest).catch((e) => { errs.set(f.short, e.message); return null; }) : null));
  // mfapi failed for some funds: fetch those in one call from TigZig instead.
  const gaps = held.map((f, i) => (matches[i] && !histories[i] ? matches[i].code : null)).filter(Boolean);
  if (gaps.length) {
    try {
      const got = await bulkHistories(gaps, earliest);
      held.forEach((f, i) => { if (matches[i] && !histories[i] && got.has(Number(matches[i].code))) { histories[i] = got.get(Number(matches[i].code)); errs.delete(f.short); } });
    } catch { /* keep the mfapi errors */ }
  }
  // Category (for the index comparison) and facts from TigZig, one call for all funds.
  let details = new Map();
  const codes = matches.filter(Boolean).map((m) => m.code);
  if (codes.length) {
    try {
      const j = await getJson(`${TIGZIG}/details?schemes=${[...codes].sort().join(',')}&view=compact`, 86400);
      details = new Map((j.data || []).map((d) => [Number(d.scheme_code), d]));
    } catch (e) {
      warnings.push(`Fund costs and details unavailable (${e.message}).`);
    }
  }

  const rows = [];
  const needBench = new Set();
  held.forEach((f, i) => {
    const m = matches[i];
    const h = histories[i];
    if (!m || !h?.series.length) {
      warnings.push(`No live NAV for ${f.short}: ${errs.has(f.short) ? `data source unavailable (${errs.get(f.short)})` : 'no matching scheme on AMFI'}.`);
      return;
    }
    const last = h.series.at(-1);
    // Guard against a wrong match: the sheet's NAV (if any) should be close to the live one.
    if (f.nav > 0 && Math.abs(last.nav / f.nav - 1) > 0.15) {
      warnings.push(`Skipped live NAV for ${f.short}: matched "${m.name}" but its NAV ${last.nav} is far from the sheet's ${f.nav}.`);
      return;
    }
    const category = h.meta.scheme_category || (details.get(Number(m.code))?.category_sub ? `Equity Scheme - ${details.get(Number(m.code)).category_sub}` : '');
    const bKey = benchmarkKey(category);
    if (bKey) needBench.add(bKey);
    rows.push({ f, m, h, last, category, bKey });
  });

  const benchHist = {};
  await Promise.all([...needBench].map(async (k) => {
    try { benchHist[k] = await getHistory(BENCHMARKS[k].code, earliest); } catch { /* try TigZig below */ }
  }));
  const benchGaps = [...needBench].filter((k) => !benchHist[k]);
  if (benchGaps.length) {
    const got = await bulkHistories(benchGaps.map((k) => BENCHMARKS[k].code), earliest).catch(() => new Map());
    for (const k of benchGaps) {
      if (got.has(Number(BENCHMARKS[k].code))) benchHist[k] = got.get(Number(BENCHMARKS[k].code));
      else warnings.push(`Benchmark ${BENCHMARKS[k].name} unavailable.`);
    }
  }
  const benchmarks = Object.fromEntries(Object.entries(benchHist).map(([k, h]) => [k, {
    name: BENCHMARKS[k].name,
    r1y: trailingReturn(h.series, 1),
    r3y: trailingReturn(h.series, 3),
    r5y: trailingReturn(h.series, 5),
  }]));

  const out = rows.map(({ f, m, h, last, category, bKey }) => {
    const liveValue = f.units * last.nav;
    const startT = toT(f.date);
    const since = Number.isFinite(startT) ? returnSince(h.series, startT) : null;
    const bh = bKey ? benchHist[bKey] : null;
    const bSince = bh && Number.isFinite(startT) ? returnSince(bh.series, startT) : null;
    const r3y = trailingReturn(h.series, 3);
    const b3y = bKey && benchmarks[bKey] ? benchmarks[bKey].r3y : null;
    // Fund-vs-index on equal terms: the invested amount put into each on the same start date.
    // (Your actual value differs because top-ups went in later; that timing effect is excluded.)
    const fundSameTiming = since && bSince && f.invested ? f.invested * since.factor : null;
    const est = costDateReturn(h.series, f);
    const indexValue = fundSameTiming !== null ? f.invested * bSince.factor : null;
    return {
      fund: f.fund,
      short: f.short,
      schemeCode: m.code,
      schemeName: m.name,
      category: category.replace(/^Equity Schemes? - /, '').replace(/^Hybrid Scheme - /, 'Hybrid: '),
      navDate: new Date(last.t).toISOString().slice(0, 10),
      liveNav: last.nav,
      sheetNav: f.nav || null,
      units: f.units,
      invested: f.invested,
      sheetValue: f.value,
      liveValue,
      r1y: trailingReturn(h.series, 1),
      r3y,
      r5y: trailingReturn(h.series, 5),
      ...drawdowns(h.series, 3),
      benchmark: bKey ? BENCHMARKS[bKey].name : null,
      bench1y: bKey && benchmarks[bKey] ? benchmarks[bKey].r1y : null,
      bench3y: b3y,
      vsIndex3y: r3y !== null && b3y !== null ? r3y - b3y : null,
      sinceDate: f.date,
      sinceCagr: since?.cagr ?? null,
      benchSinceCagr: bSince?.cagr ?? null,
      vsIndexSince: since?.cagr != null && bSince?.cagr != null ? since.cagr - bSince.cagr : null,
      fundSameTiming,
      indexValue,
      selectionEdge: fundSameTiming !== null ? fundSameTiming - indexValue : null,
      sip: !!f.sip,
      costDate: est?.date ?? null,
      estCagr: est?.cagr ?? null,
    };
  }).sort((a, b) => b.liveValue - a.liveValue);

  // Fund facts (expense ratio, size, riskometer, managers) from TigZig's open AMFI-based API.
  for (const r of out) {
    const d = details.get(Number(r.schemeCode));
    if (!d) continue;
    const ter = d.ter?.direct ?? d.ter?.regular ?? null;
    r.ter = ter === null ? null : ter / 100;
    r.terDate = d.ter?.date || null;
    r.aumCr = d.amfi_daily?.fund_aum_cr_all_plans ?? null;
    r.riskometer = d.amfi_daily?.riskometer || null;
    r.officialBenchmark = d.amfi_daily?.benchmark || null;
    r.managers = (d.ssd?.fund_managers || []).map((x) => ({ name: x.name, since: x.since }));
    r.launched = d.ssd?.allotment_date || null;
    r.annualCost = r.ter !== null ? r.liveValue * r.ter : null;
  }

  const s = (k) => out.reduce((a, r) => a + (r[k] || 0), 0);
  const compared = out.filter((r) => r.indexValue !== null);
  const totals = {
    liveValue: s('liveValue'),
    sheetValue: s('sheetValue'),
    invested: s('invested'),
    matched: out.length,
    held: held.length,
    partial: out.length < held.length,
    heldSheetValue: held.reduce((a, f) => a + (f.value || 0), 0),
    navDate: out.map((r) => r.navDate).sort().at(-1) || null,
    indexValue: compared.reduce((a, r) => a + r.indexValue, 0),
    comparedValue: compared.reduce((a, r) => a + r.fundSameTiming, 0),
    selectionEdge: compared.reduce((a, r) => a + r.selectionEdge, 0),
    comparedCount: compared.length,
    annualCost: s('annualCost'),
    weightedTer: out.some((r) => r.ter != null) ? s('annualCost') / out.filter((r) => r.ter != null).reduce((a, r) => a + r.liveValue, 0) : null,
    beatingIndex3y: out.filter((r) => r.vsIndex3y !== null && r.vsIndex3y > 0).length,
    withIndex3y: out.filter((r) => r.vsIndex3y !== null).length,
  };
  return { funds: out, totals, benchmarks, fx, warnings };
}

// ---------- rule-based messages ----------

const pctS = (v, d = 1) => `${(Math.abs(v) * 100).toFixed(d)}%`;
const inrS = (v) => `₹${Math.round(Math.abs(v)).toLocaleString('en-IN')}`;

export function marketMessages(market, retirement) {
  const msgs = [];
  if (!market) return msgs;
  const add = (level, text) => msgs.push({ level, area: 'Market', text });
  const t = market.totals;

  if (t.sheetValue && Math.abs(t.liveValue / t.sheetValue - 1) > 0.01) {
    const d = t.liveValue - t.sheetValue;
    add('info', `At live NAVs (${t.navDate}) ${t.partial ? `the ${t.matched} of ${t.held} funds that loaded are` : `your ${t.matched} funds are`} worth ${inrS(t.liveValue)}, ${inrS(d)} ${d >= 0 ? 'more' : 'less'} than the sheet shows.`);
  }
  if (t.comparedCount) {
    const d = t.selectionEdge;
    add(d >= 0 ? 'positive' : 'warning', `Fund choice vs index funds: picking these ${t.comparedCount} active funds instead of their category index ${d >= 0 ? 'earned' : 'cost'} about ${inrS(d)} (same amounts, same start dates).`);
  }
  const lagging = market.funds.filter((r) => r.vsIndex3y !== null && r.vsIndex3y < -0.02);
  if (lagging.length) add('warning', `Trailing their index by more than 2% a year over 3 years: ${lagging.map((r) => `${r.short} (${pctS(r.vsIndex3y)} behind ${r.benchmark})`).join(', ')}.`);
  const beating = market.funds.filter((r) => r.vsIndex3y !== null && r.vsIndex3y > 0.02);
  if (beating.length) add('positive', `Beating their index by more than 2% a year over 3 years: ${beating.map((r) => r.short).join(', ')}.`);
  const dipped = market.funds.filter((r) => r.fromHigh !== null && r.fromHigh < -0.15);
  if (dipped.length) add('info', `More than 15% below their 1-year high: ${dipped.map((r) => `${r.short} (${pctS(r.fromHigh, 0)})`).join(', ')}.`);
  if (market.fx && retirement?.fx && Math.abs(market.fx.rate / retirement.fx - 1) > 0.02) {
    const d = retirement.totalINR * (market.fx.rate / retirement.fx - 1);
    add('info', `Your sheet converts MYR at ₹${retirement.fx.toFixed(2)}; today's rate is ₹${market.fx.rate.toFixed(2)}, which changes PRS + EPF by ${d >= 0 ? '+' : '−'}${inrS(d)}.`);
  }
  return msgs;
}

/** NAV of a scheme on (or just before) an ISO date, from the cached history. */
export async function navOnDate(code, isoDate) {
  const t = Date.parse(isoDate + 'T00:00:00Z');
  const h = await getHistory(code, t);
  return navOn(h.series, t)?.nav ?? null;
}
