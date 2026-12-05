// Per-stock research for the Equity holdings: latest news (Google News RSS) and the last
// four reported quarters (Yahoo Finance's public fundamentals feed), with a rule-based view.
// Only tickers and company names are sent out; never quantities or values.

const DAY = 86400000;
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; portfolio-insights)' };

async function get(url, ttl, as = 'json') {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000), cf: { cacheTtl: ttl, cacheEverything: true } });
  if (!res.ok) throw new Error(`${new URL(url).host} returned ${res.status}`);
  return as === 'json' ? res.json() : res.text();
}

const yahooSymbol = (h) => (h.currency === 'INR' ? `${h.ticker}.${h.exchange === 'BOM' || h.exchange === 'BSE' ? 'BO' : 'NS'}` : h.ticker);

// ---------- company name ----------

const SUFFIX = /[,.]?\s*\b(limited|ltd\.?|inc\.?|incorporated|corporation|corp\.?|plc|company|co\.)\s*$/i;
export function cleanCompany(name = '') {
  let n = name.trim();
  for (let i = 0; i < 2; i++) n = n.replace(SUFFIX, '').trim();
  return n;
}

async function companyName(h) {
  try {
    const j = await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(yahooSymbol(h))}&quotesCount=1&newsCount=0`, 86400 * 7);
    const q = (j.quotes || [])[0];
    if (q && (q.longname || q.shortname)) return { name: cleanCompany(q.longname || q.shortname), sector: q.sectorDisp || q.sector || null, industry: q.industryDisp || null };
  } catch { /* fall back to the sheet's name */ }
  return { name: cleanCompany(h.name), sector: null, industry: null };
}

// ---------- news ----------

const decode = (s = '') => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, '&')
  .trim();
const tag = (block, t) => {
  const m = block.match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`));
  return m ? decode(m[1]) : '';
};

const UP = /\b(beats?|surges?|soars?|jumps?|rall(y|ies)|gains?|record|upgrades?|raises?|buyback|wins?|strong|outperform|hikes? (target|dividend)|bullish|growth)\b/i;
const DOWN = /\b(miss(es)?|falls?|fell|plunges?|slumps?|drops?|downgrades?|cuts?|probe|penalty|fine[ds]?|loss(es)?|weak|bearish|sell-?off|lawsuit|resigns?|tumbles?|sinks?)\b/i;
/** Keyword tone of a headline: 'up', 'down' or null when mixed or neutral. */
export function headlineTone(title) {
  const u = UP.test(title);
  const d = DOWN.test(title);
  return u && !d ? 'up' : d && !u ? 'down' : null;
}

// Quote/price pages that show up in news search but carry no news.
const NOISE = /share price.*live|stock price,? (news|quote)|price (chart|today)|seasonal returns|stock price & chart|technical analysis chart|price target & forecast/i;

/**
 * Google News RSS -> [{title, source, date, link, tone}] newest first, de-duplicated.
 * With `name`, keeps only headlines that mention the company (or `ticker`).
 */
export function parseRss(xml, max = 10, name = '', ticker = '') {
  const must = [name, ticker].filter(Boolean).map((x) => x.toLowerCase());
  const seen = new Set();
  const out = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const source = tag(m[1], 'source');
    let title = tag(m[1], 'title');
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const key = title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
    if (!title || seen.has(key) || NOISE.test(title)) continue;
    if (must.length && !must.some((x) => title.toLowerCase().includes(x))) continue;
    seen.add(key);
    const t = Date.parse(tag(m[1], 'pubDate'));
    const link = tag(m[1], 'link');
    out.push({ title, source, date: Number.isFinite(t) ? new Date(t).toISOString() : null, link: /^https:\/\//.test(link) ? link : null, tone: headlineTone(title) });
  }
  return out.sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, max);
}

async function newsFor(name, ticker, currency) {
  const q = `"${name}" (shares OR stock OR results OR earnings) when:14d`;
  const loc = currency === 'INR' ? 'hl=en-IN&gl=IN&ceid=IN:en' : 'hl=en-US&gl=US&ceid=US:en';
  const xml = await get(`https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${loc}`, 1800, 'text');
  return parseRss(xml, 10, name, ticker);
}

// ---------- quarterly results ----------

const SERIES = ['quarterlyTotalRevenue', 'quarterlyOperatingIncome', 'quarterlyNetIncome'];

/** Yahoo timeseries JSON -> [{date, revenue, operating, net}] oldest first. */
export function parseQuarters(j) {
  const byDate = new Map();
  for (const r of j?.timeseries?.result || []) {
    const type = r.meta?.type?.[0];
    const key = { quarterlyTotalRevenue: 'revenue', quarterlyOperatingIncome: 'operating', quarterlyNetIncome: 'net' }[type];
    if (!key) continue;
    for (const p of r[type] || []) {
      if (!p || p.reportedValue?.raw === undefined) continue;
      const q = byDate.get(p.asOfDate) || { date: p.asOfDate, revenue: null, operating: null, net: null };
      q[key] = p.reportedValue.raw;
      byDate.set(p.asOfDate, q);
    }
  }
  return [...byDate.values()].filter((q) => q.revenue !== null || q.net !== null).sort((a, b) => a.date.localeCompare(b.date));
}

const growth = (a, b) => (a === null || b === null || !b ? null : (a - b) / Math.abs(b));
const pctS = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(0)}%`;

/** Rule-based view from the last four quarters (plus the year-ago quarter when present). */
export function resultsView(quarters, now = Date.now()) {
  if (!quarters.length) return { status: 'none', label: 'No data', reasons: ['No quarterly results available from the free data source.'] };
  const last = quarters.at(-1);
  const ageDays = (now - Date.parse(last.date + 'T00:00:00Z')) / DAY;
  const last4 = quarters.slice(-4);
  if (ageDays > 200 || last4.length < 3) {
    return { status: 'stale', label: 'Out of date', latest: last.date, quarters: last4, reasons: [`The free data source only has results up to ${last.date}, too old for a view.`] };
  }
  const yearAgo = [...quarters].reverse().find((q) => {
    const gap = (Date.parse(last.date) - Date.parse(q.date)) / DAY;
    return gap > 330 && gap < 400;
  }) || null;
  const margin = (q) => (q && q.revenue ? (q.net ?? 0) / q.revenue : null);
  const revYoY = yearAgo ? growth(last.revenue, yearAgo.revenue) : null;
  const netYoY = yearAgo ? growth(last.net, yearAgo.net) : null;
  const first = last4[0];
  const mNow = margin(last);
  const mThen = margin(yearAgo || first);
  const marginChange = mNow !== null && mThen !== null ? mNow - mThen : null;
  let ups = 0;
  for (let i = 1; i < last4.length; i++) if (last4[i].revenue > last4[i - 1].revenue) ups++;
  const losses = last4.filter((q) => q.net !== null && q.net < 0).length;

  let score = 0;
  const reasons = [];
  if (revYoY !== null) {
    score += revYoY > 0.1 ? 1 : revYoY < 0 ? -1 : 0;
    reasons.push(`Revenue ${pctS(revYoY)} vs the same quarter last year.`);
  }
  if (netYoY !== null && yearAgo.net > 0) {
    score += netYoY > 0.1 ? 1 : netYoY < 0 ? -1 : 0;
    reasons.push(`Net profit ${pctS(netYoY)} year on year.`);
  } else if (yearAgo && yearAgo.net <= 0 && last.net > 0) {
    score += 1;
    reasons.push('Back to a profit from a loss a year ago.');
  }
  if (marginChange !== null) {
    score += marginChange > 0.01 ? 1 : marginChange < -0.01 ? -1 : 0;
    reasons.push(`Net margin ${(mNow * 100).toFixed(1)}%, ${marginChange >= 0 ? 'up' : 'down'} ${Math.abs(marginChange * 100).toFixed(1)} points${yearAgo ? ' on a year ago' : ' over the period'}.`);
  }
  if (last4.length >= 3) {
    if (ups === last4.length - 1) { score += 1; reasons.push(`Revenue rose in each of the last ${ups} quarters.`); }
    else if (ups === 0) { score -= 1; reasons.push(`Revenue fell in each of the last ${last4.length - 1} quarters.`); }
    else reasons.push(`Revenue rose in ${ups} of the last ${last4.length - 1} quarter-on-quarter steps.`);
  }
  if (losses) { score -= losses > 1 ? 2 : 1; reasons.push(`Reported a loss in ${losses} of the last ${last4.length} quarters.`); }

  const [status, label] = score >= 2 ? ['positive', 'Strengthening'] : score >= 0 ? ['info', 'Steady'] : score === -1 ? ['warning', 'Mixed'] : ['critical', 'Weakening'];
  return { status, label, score, latest: last.date, quarters: last4, yearAgo, revYoY, netYoY, margin: mNow, marginChange, reasons };
}

async function quartersFor(h) {
  const p2 = Math.floor(Date.now() / 1000);
  const p1 = p2 - 800 * 86400;
  const j = await get(`https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(yahooSymbol(h))}?type=${SERIES.join(',')}&period1=${p1}&period2=${p2}`, 21600);
  return parseQuarters(j);
}

// ---------- all holdings ----------

/** holdings: parseEquity() rows. Returns {generatedAt, stocks:[...], warnings}. */
export async function stockResearch(holdings) {
  const warnings = [];
  const unique = [...new Map(holdings.map((h) => [h.ticker, h])).values()];
  const stocks = await Promise.all(unique.map(async (h) => {
    const info = await companyName(h);
    const [news, quarters] = await Promise.all([
      newsFor(info.name, h.ticker, h.currency).catch((e) => { warnings.push(`News for ${h.ticker} unavailable (${e.message}).`); return []; }),
      quartersFor(h).catch((e) => { warnings.push(`Results for ${h.ticker} unavailable (${e.message}).`); return []; }),
    ]);
    return { ticker: h.ticker, exchange: h.exchange, currency: h.currency, company: info.name, sector: info.sector, industry: info.industry, news, results: resultsView(quarters) };
  }));
  return { generatedAt: new Date().toISOString(), stocks, warnings };
}
