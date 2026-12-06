import { verifyAccess, AuthError } from './access.js';
import { batchGet } from './google.js';
import { parseNetWorthHistory, parseEquity, parseMutualFundTab, parseTransactions } from './parse.js';
import { netWorthInsights, convertEquity, equityInsights, rsuInsights, mutualFundInsights, retirementInsights, spendingInsights, buildMessages } from './insights.js';
import { marketData, marketMessages, getRates, navOnDate } from './market.js';
import { parseCasSummary, parseCasTransactions, casInsights } from './cas.js';
import { stockResearch } from './stocks.js';
import { sampleSheets } from '../fixtures/sample.js';

// Tabs read from the Finance sheet. Bank tabs are limited to their transaction columns so the
// pivot tables next to them are ignored.
const RANGES = {
  History_Log_2: 'History_Log_2!A1:Z',
  Equity: 'Equity!A1:Z',
  MutualFund: 'MutualFund!A1:Z',
  BankDataINR: 'BankDataINR!A1:J',
};

// Optional: a CAS detailed report (MFCentral) imported into the sheet with File > Import >
// "Insert new sheet(s)", which adds these two tabs. Kept out of RANGES so the debug route can
// never show them (their header block has PAN and contact details).
const CAS_RANGES = ["'Portfolio Details'!A1:H", "'Transaction Details'!A1:F"];

async function loadCas(env) {
  if (env.MOCK_DATA === 'true') return null;
  // An upload from the dashboard wins over tabs imported into the sheet.
  const up = env.CAS ? await env.CAS.get('cas', 'json').catch(() => null) : null;
  if (up?.tx?.length) return { ...up, source: 'upload' };
  try {
    const s = await batchGet(env, CAS_RANGES);
    return { summary: s['Portfolio Details'] || [], tx: s['Transaction Details'] || [], source: 'sheet' };
  } catch {
    return null; // tabs not imported (yet)
  }
}

// Server-side copy of the browser's trimming: only the From/To dates and the tables from
// their header row down are kept, with folio numbers blanked.
function trimCasRows(rows) {
  if (!Array.isArray(rows)) return [];
  const clean = rows.filter(Array.isArray).slice(0, 5000).map((r) => r.slice(0, 12).map((v) => (typeof v === 'number' ? v : String(v ?? '').slice(0, 300))));
  const dates = clean.slice(0, 12).filter((r) => /^(from|to) date/i.test(String(r[0]).trim()));
  const hi = clean.findIndex((r) => /^scheme name/i.test(String(r[0]).trim()));
  if (hi < 0) return [];
  const folio = clean[hi].findIndex((h) => /folio/i.test(String(h)));
  return [...dates, ...clean.slice(hi)].map((r) => r.map((v, i) => (i === folio ? '' : v)));
}

async function saveCas(request, env, url) {
  if (!env.CAS) return json({ error: 'Upload storage is not set up (no CAS KV binding).' }, 501);
  // Same-origin only: the Access cookie alone shouldn't let another site post here.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return json({ error: 'Bad origin' }, 403);
  if (!/^application\/json/.test(request.headers.get('content-type') || '')) return json({ error: 'Expected JSON' }, 415);
  const text = await request.text();
  if (text.length > 2_000_000) return json({ error: 'File too large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'Invalid JSON' }, 400); }
  const summary = trimCasRows(body.summary);
  const tx = trimCasRows(body.tx);
  const parsed = parseCasTransactions(tx);
  if (!parsed.txs.length) return json({ error: 'No transactions found. Upload the CAS detailed report (.xlsx) from MFCentral, CAMS or KFintech.' }, 422);
  const funds = parseCasSummary(summary);
  const record = { summary, tx, uploadedAt: new Date().toISOString(), fromDate: parsed.fromDate, toDate: parsed.toDate };
  await env.CAS.put('cas', JSON.stringify(record));
  memo = null;
  return json({ ok: true, transactions: parsed.txs.length, funds: funds.length, fromDate: parsed.fromDate, toDate: parsed.toDate });
}

let memo = null; // { at, payload } per isolate
let stocksMemo = null; // { at, payload } per isolate

async function loadSheets(env) {
  if (env.MOCK_DATA === 'true') return { sheets: sampleSheets(), warnings: ['Showing synthetic sample data (MOCK_DATA=true).'] };
  try {
    return { sheets: await batchGet(env, Object.values(RANGES)), warnings: [] };
  } catch (err) {
    // A missing/renamed tab fails the whole batch; retry one by one so the rest still loads.
    if (!/error 400/.test(String(err.message))) throw err;
    const sheets = {};
    const warnings = [];
    for (const [name, range] of Object.entries(RANGES)) {
      try {
        Object.assign(sheets, await batchGet(env, [range]));
      } catch {
        warnings.push(`Could not read tab "${name}" - was it renamed?`);
      }
    }
    return { sheets, warnings };
  }
}

async function buildPayload(env) {
  const [{ sheets, warnings }, casRows] = await Promise.all([loadSheets(env), loadCas(env)]);
  const get = (n) => sheets[n] || [];

  const history = parseNetWorthHistory(get('History_Log_2'));
  if (history.glitches.length) warnings.push(`Ignored ${history.glitches.length} glitchy snapshot(s) in History_Log_2 (${history.glitches.join(', ')}): the total was far off both neighbouring days.`);
  const netWorth = netWorthInsights(history);
  // Today's FX (USD->INR for US stocks, MYR->INR for PRS/EPF). Sample data uses fixed rates.
  const liveOn = env.MOCK_DATA !== 'true' && env.MARKET_DATA !== 'false';
  let rates = env.MOCK_DATA === 'true' ? { usdInr: 83, myrInr: 18, date: 'sample', source: 'sample rate' } : null;
  if (liveOn) rates = await getRates().catch((e) => { warnings.push(`Live exchange rates unavailable (${e.message}).`); return null; });
  // Employer RSUs (RSU_TICKERS, default DELL) are their own entity, not part of direct equity.
  const rsuSet = new Set((env.RSU_TICKERS ?? 'DELL').split(',').map((t) => t.trim().toUpperCase()).filter(Boolean));
  const allEquity = convertEquity(parseEquity(get('Equity')), rates, warnings);
  const equity = equityInsights(allEquity.filter((h) => !rsuSet.has(h.ticker.toUpperCase())));
  const rsu = rsuInsights(allEquity.filter((h) => rsuSet.has(h.ticker.toUpperCase())));
  const mfTab = parseMutualFundTab(get('MutualFund'));
  // Live NAVs, index comparison and FX from free public APIs (skipped for synthetic data).
  let market = null;
  if (liveOn && mfTab.funds.length) {
    try {
      market = await marketData(mfTab.funds, rates, { kv: env.CAS || null });
      warnings.push(...market.warnings);
    } catch (err) {
      warnings.push(`Live market data unavailable: ${err.message}`);
    }
  }
  const estimates = market ? new Map(market.funds.filter((r) => r.estCagr !== null).map((r) => [r.fund, r])) : new Map();
  // Transactions (CAS): exact XIRR per fund, which replaces the estimate above.
  let cas = null;
  if (casRows) {
    try {
      const hurdle = Number(env.MF_HURDLE_RATE || 0.07);
      cas = !casRows.tx.length ? null : await casInsights(parseCasSummary(casRows.summary), parseCasTransactions(casRows.tx), {
        live: market?.funds || [],
        sheetFunds: mfTab.funds,
        openingNav: liveOn ? navOnDate : null,
        hurdle,
      });
      if (cas) Object.assign(cas, { source: casRows.source, uploadedAt: casRows.uploadedAt || null });
      for (const f of cas?.funds || []) {
        if (f.fund && f.open && f.xirr !== null) estimates.set(f.fund, { estCagr: f.xirr, basis: 'xirr', costDate: f.opening ? f.opening.date : f.first, sinceReportStart: f.sinceReportStart, fdValue: f.fdValue, vsFd: f.vsFd });
      }
    } catch (err) {
      warnings.push(`Could not read the CAS transactions: ${err.message}`);
    }
  }
  const mf = mutualFundInsights(mfTab.funds, { hurdle: Number(env.MF_HURDLE_RATE || 0.07), estimates });
  const retirement = retirementInsights(mfTab.retirement);
  const spending = spendingInsights(parseTransactions(get('BankDataINR'), 'INR'));
  const defaultExcluded = (env.DEFAULT_EXCLUDED_CATEGORIES || '').split(',').map((s) => s.trim()).filter(Boolean);

  for (const [label, ok] of [
    ['net-worth history (History_Log_2)', !!netWorth],
    ['equity holdings (Equity)', !!equity],
    ['mutual funds (MutualFund)', !!mf],
    ['bank transactions (BankDataINR)', !!spending.INR],
  ]) if (!ok) warnings.push(`No data parsed for ${label}.`);

  // Degraded when a live source failed: cache it briefly so the next load tries again.
  const degraded = liveOn && (!rates || !market || market.totals.partial);
  return {
    generatedAt: new Date().toISOString(),
    degraded,
    warnings,
    messages: [...buildMessages({ netWorth, equity, mf, retirement, spending, rsu }, defaultExcluded), ...marketMessages(market, retirement), ...casMessages(cas)],
    netWorth,
    equity,
    rsu,
    mutualFunds: mf,
    retirement,
    market,
    cas,
    spending,
    defaultExcludedCategories: defaultExcluded,
  };
}

function casMessages(cas) {
  if (!cas) return [];
  const out = [];
  const t = cas.totals;
  const inr = (v) => `₹${Math.round(Math.abs(v)).toLocaleString('en-IN')}`;
  if (t.xirr !== null) {
    out.push({ level: t.vsFd !== null && t.vsFd < 0 ? 'warning' : 'positive', area: 'Transactions', text: `From your transactions since ${cas.fromDate}, your mutual funds returned ${(t.xirr * 100).toFixed(1)}% a year (XIRR)${t.vsFd !== null ? `, ${inr(t.vsFd)} ${t.vsFd >= 0 ? 'more' : 'less'} than an FD at the same dates would have made` : ''}.` });
  }
  const lag = cas.funds.filter((f) => f.open && f.vsFd !== null && f.vsFd < 0);
  if (lag.length) out.push({ level: 'warning', area: 'Transactions', text: `Behind an FD on the same deposits: ${lag.map((f) => `${f.short} (${inr(f.vsFd)})`).join(', ')}.` });
  for (const w of cas.warnings) out.push({ level: 'info', area: 'Transactions', text: w });
  return out;
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    try {
      await verifyAccess(request, env);
    } catch (err) {
      if (err instanceof AuthError) return json({ error: 'Unauthorized', detail: err.message }, 401);
      throw err;
    }

    try {
      if (url.pathname === '/api/insights') {
        const ttl = Number(env.CACHE_SECONDS || 300) * 1000;
        const force = url.searchParams.get('refresh') === '1';
        if (!force && memo && Date.now() - memo.at < (memo.payload.degraded ? Math.min(ttl, 60000) : ttl)) return json({ ...memo.payload, cached: true });
        const payload = await buildPayload(env);
        memo = { at: Date.now(), payload };
        return json({ ...payload, cached: false });
      }

      // Setup aid: shows the first rows of each tab so you can check that headers are detected.
      // News and quarterly results per stock. Separate from /api/insights so the dashboard
      // loads first and this fills in after; it reads only the Equity tab.
      if (url.pathname === '/api/stocks') {
        const force = url.searchParams.get('refresh') === '1';
        const stocksTtl = stocksMemo?.payload.warnings.length ? 2 * 60 * 1000 : 30 * 60 * 1000;
        if (!force && stocksMemo && Date.now() - stocksMemo.at < stocksTtl) return json({ ...stocksMemo.payload, cached: true });
        if (env.MOCK_DATA === 'true' || env.MARKET_DATA === 'false') return json({ generatedAt: new Date().toISOString(), stocks: [], warnings: ['Stock news and results are off for sample data.'] });
        const sheets = await batchGet(env, [RANGES.Equity]);
        const payload = await stockResearch(parseEquity(sheets.Equity || []));
        stocksMemo = { at: Date.now(), payload };
        return json(payload);
      }

      if (url.pathname === '/api/cas') {
        if (request.method === 'POST') return await saveCas(request, env, url);
        if (request.method === 'DELETE') {
          const origin = request.headers.get('origin');
          if (origin && origin !== url.origin) return json({ error: 'Bad origin' }, 403);
          if (env.CAS) await env.CAS.delete('cas');
          memo = null;
          return json({ ok: true });
        }
        return json({ error: 'Method not allowed' }, 405);
      }

      if (url.pathname === '/api/debug/headers') {
        const tab = url.searchParams.get('tab');
        if (tab && env.MOCK_DATA !== 'true') {
          // Only the tabs the dashboard reads, so this route can't expose other tabs.
          if (!Object.hasOwn(RANGES, tab)) return json({ error: `tab must be one of: ${Object.keys(RANGES).join(', ')}` }, 400);
          const rows = Math.min(Math.max(Number(url.searchParams.get('rows')) || 60, 1), 1000);
          const data = await batchGet(env, [`'${tab}'!A1:Z${rows}`]);
          return json({ tab, rows: Object.values(data)[0] || [] });
        }
        const [{ sheets, warnings }, casRows] = await Promise.all([loadSheets(env), loadCas(env)]);
        const preview = Object.fromEntries(Object.entries(sheets).map(([k, rows]) => [k, rows.slice(0, 5).map((r) => r.slice(0, 26))]));
        return json({ warnings, preview });
      }

      return json({ error: 'Not found' }, 404);
    } catch (err) {
      console.error(err);
      return json({ error: 'Failed to load data', detail: String(err.message || err) }, 502);
    }
  },
};
