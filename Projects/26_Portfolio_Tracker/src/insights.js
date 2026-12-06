// Turns parsed sheet data into dashboard numbers and rule-based insight messages.

const sum = (arr, f = (x) => x) => arr.reduce((a, x) => a + (f(x) || 0), 0);


// ---------- net worth ----------

function pointOnOrBefore(points, isoDate) {
  let best = null;
  for (const p of points) if (p.date <= isoDate) best = p;
  return best;
}
function shiftDays(iso, days) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function netWorthInsights(history) {
  const pts = history.points;
  if (!pts.length) return null;
  const latest = pts[pts.length - 1];

  const change = (label, ref) => {
    if (!ref || ref === latest) return { label, available: false };
    return { label, available: true, from: ref.date, abs: latest.total - ref.total, pct: ref.total ? (latest.total - ref.total) / ref.total : 0 };
  };
  const prev = pts.length > 1 ? pts[pts.length - 2] : null;
  const ytdRef = pointOnOrBefore(pts, `${latest.date.slice(0, 4)}-01-01`) || pts.find((p) => p.date.startsWith(latest.date.slice(0, 4)));
  const changes = [
    change('1 day', prev),
    change('1 week', pointOnOrBefore(pts, shiftDays(latest.date, -7))),
    change('1 month', pointOnOrBefore(pts, shiftDays(latest.date, -30))),
    change('YTD', ytdRef),
    change('1 year', pointOnOrBefore(pts, shiftDays(latest.date, -365))),
  ];

  // Peak and drawdown
  let peak = pts[0];
  let maxDd = { pct: 0 };
  let runPeak = pts[0];
  for (const p of pts) {
    if (p.total > peak.total) peak = p;
    if (p.total > runPeak.total) runPeak = p;
    const dd = runPeak.total ? (p.total - runPeak.total) / runPeak.total : 0;
    if (dd < maxDd.pct) maxDd = { pct: dd, peakDate: runPeak.date, troughDate: p.date };
  }

  // Allocation (assets with a positive value) and liabilities (negative values, e.g. Loan)
  const total = latest.total || sum(Object.values(latest.parts));
  const monthAgo = pointOnOrBefore(pts, shiftDays(latest.date, -30));
  const allocation = Object.entries(latest.parts)
    .filter(([, v]) => v > 0)
    .map(([name, value]) => ({
      name,
      value,
      share: total ? value / total : 0,
      change30d: monthAgo && monthAgo !== latest ? value - (monthAgo.parts[name] || 0) : null,
    }))
    .sort((a, b) => b.value - a.value);
  const liabilities = Object.entries(latest.parts)
    .filter(([, v]) => v < 0)
    .map(([name, value]) => ({ name, value }));

  return {
    asOf: latest.date,
    total: latest.total,
    changes,
    allTimeHigh: { date: peak.date, value: peak.total, fromHighPct: peak.total ? (latest.total - peak.total) / peak.total : 0 },
    maxDrawdown: maxDd,
    allocation,
    liabilities,
    series: pts.map((p) => ({ date: p.date, total: p.total })),
  };
}

// ---------- equity ----------

/**
 * Converts non-INR holdings to INR at today's rate, keeping the native prices for display.
 * Holdings whose currency has no rate are dropped with a warning.
 */
export function convertEquity(holdings, rates, warnings = []) {
  const out = [];
  for (const h of holdings) {
    if (h.currency === 'INR' || !h.currency) { out.push({ ...h, currency: 'INR', fx: 1 }); continue; }
    const fx = h.currency === 'USD' ? rates?.usdInr : null;
    if (!fx) { warnings.push(`${h.name} (${h.currency}) left out of Equity: no live ${h.currency}→INR rate right now.`); continue; }
    out.push({
      ...h,
      fx,
      nativeInvested: h.invested,
      nativeCurrent: h.current,
      nativePnl: h.pnl,
      invested: h.invested * fx,
      current: h.current * fx,
      pnl: h.pnl * fx,
      dividend: h.dividend * fx,
    });
  }
  return out;
}

/**
 * Employer RSUs (e.g. DELL), kept apart from direct equity: a separate entity in the net worth,
 * valued in INR at today's rate. `avg` is the sheet's cost basis per share (for RSUs, the
 * market value on the vest date), so the gain is the change since vesting.
 */
export function rsuInsights(holdings) {
  if (!holdings.length) return null;
  const rows = holdings.map((h) => ({
    ticker: h.ticker,
    name: h.name,
    exchange: h.exchange,
    currency: h.currency,
    shares: h.qty,
    price: h.ltp,
    costPerShare: h.avg,
    fx: h.fx,
    nativeValue: h.nativeCurrent ?? h.current,
    nativeCost: h.nativeInvested ?? h.invested,
    value: h.current,
    cost: h.invested,
    gain: h.current - h.invested,
    gainPct: h.invested ? h.current / h.invested - 1 : null,
  })).sort((a, b) => b.value - a.value);
  return { holdings: rows, value: sum(rows, (r) => r.value), cost: sum(rows, (r) => r.cost), shares: sum(rows, (r) => r.shares) };
}

export function equityInsights(holdings) {
  if (!holdings.length) return null;
  const invested = sum(holdings, (h) => h.invested);
  const current = sum(holdings, (h) => h.current);
  const pnl = sum(holdings, (h) => h.pnl);
  const withWeight = holdings
    .map((h) => ({ ...h, weight: current ? h.current / current : 0 }))
    .sort((a, b) => b.current - a.current);
  const byCap = {};
  for (const h of withWeight) byCap[h.mcap] = (byCap[h.mcap] || 0) + h.current;
  const capSplit = Object.entries(byCap)
    .map(([name, value]) => ({ name, value, share: current ? value / current : 0 }))
    .sort((a, b) => b.value - a.value);
  const byPnl = [...withWeight].sort((a, b) => b.pnl - a.pnl);
  return {
    count: holdings.length,
    invested,
    current,
    pnl,
    pnlPct: invested ? pnl / invested : 0,
    holdings: withWeight,
    capSplit,
    topWinners: byPnl.filter((h) => h.pnl > 0).slice(0, 3),
    topLosers: byPnl.filter((h) => h.pnl < 0).reverse().slice(0, 3),
    top3Weight: sum(withWeight.slice(0, 3), (h) => h.weight),
    foreign: withWeight.filter((h) => h.currency !== 'INR').map((h) => ({ ticker: h.ticker, currency: h.currency, fx: h.fx })),
  };
}

// ---------- mutual funds ----------

const fmtInr = (v) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const pctS = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Verdict on a fund's annualised return vs the hurdle (a fixed-deposit-like rate). */
function verdict(cagr, hurdle, days) {
  if (cagr === null) return { level: 'unknown', label: 'No NAV' };
  if ((days ?? 0) < 365) return { level: 'info', label: 'Too early' };
  if (cagr >= hurdle + 0.05) return { level: 'positive', label: 'Strong' };
  if (cagr >= hurdle) return { level: 'info', label: 'Beats FD' };
  return { level: 'warning', label: 'Below FD' };
}

/**
 * estimates: optional Map fund name -> { estCagr, costDate } from live NAV history
 * (market.costDateReturn). When present it replaces the sheet's CAGR, which assumes all money
 * went in on the first-buy date and so understates funds topped up later.
 */
export function mutualFundInsights(rawFunds, { hurdle = 0.07, estimates = null } = {}) {
  if (!rawFunds.length) return null;
  const DAYMS = 86400000;
  const funds = rawFunds.map((f) => {
    const e = estimates?.get(f.fund);
    if (!e || e.estCagr === null || e.estCagr === undefined || f.priceMissing) return { ...f, sheetCagr: f.cagr, cagrBasis: 'sheet', cagrYears: (f.days ?? 0) / 365 };
    const yrs = (Date.now() - Date.parse(e.costDate + 'T00:00:00Z')) / DAYMS / 365;
    return { ...f, sheetCagr: f.cagr, cagr: e.estCagr, cagrBasis: e.basis === 'xirr' ? 'xirr' : 'estimate', costDate: e.costDate, cagrYears: yrs, sinceReportStart: !!e.sinceReportStart, fdValueExact: e.fdValue ?? null };
  });
  const priced = funds.filter((f) => !f.priceMissing);
  const invested = sum(funds, (f) => f.invested);
  const value = sum(funds, (f) => f.value);
  const pricedInvested = sum(priced, (f) => f.invested);
  const pnl = sum(priced, (f) => f.value - f.invested);

  // Category & fund-house split
  const group = (key) => {
    const m = new Map();
    for (const f of funds) {
      const g = m.get(f[key]) || { name: f[key], value: 0, invested: 0, funds: [] };
      g.value += f.value;
      g.invested += f.invested;
      g.funds.push(f.short);
      m.set(f[key], g);
    }
    return [...m.values()].map((g) => ({ ...g, share: value ? g.value / value : 0 })).sort((a, b) => b.value - a.value);
  };
  const categories = group('category');
  const houses = group('house');

  // Value-weighted annualised return (funds held >= 6 months)
  let wSum = 0;
  let wCagr = 0;
  for (const f of priced) {
    if (f.cagr === null || !Number.isFinite(f.cagr) || (f.days ?? 0) < 180) continue;
    wSum += f.value;
    wCagr += f.cagr * f.value;
  }

  const rows = funds
    .map((f) => {
      const share = value ? f.value / value : 0;
      const pnlF = f.priceMissing ? null : f.value - f.invested;
      const pnlPct = f.priceMissing || !f.invested ? null : pnlF / f.invested;
      const postTaxGain = pnlF === null ? null : pnlF - f.estTax;
      const years = (f.days ?? 0) / 365;
      const rateYears = f.cagrYears ?? years;
      const est = f.cagrBasis === 'estimate';
      const isX = f.cagrBasis === 'xirr';
      const postTaxCagr = postTaxGain !== null && f.invested && years >= 1 ? Math.pow((f.invested + postTaxGain) / f.invested, 1 / years) - 1 : null;
      const navVsAvg = f.nav && f.avgNav ? f.nav / f.avgNav - 1 : null;
      const ltcgDate = f.date ? addDays(f.date, 366) : null;
      const sameCategory = categories.find((c) => c.name === f.category);
      const v = verdict(f.cagr, hurdle, f.days);

      const notes = [];
      if (f.priceMissing) notes.push({ level: 'warning', text: 'No current NAV (GOOGLEFINANCE lookup failed). Valued at cost.' });
      if (f.cagr !== null && (f.days ?? 0) >= 365) {
        const diff = f.cagr - hurdle;
        notes.push({
          level: diff >= 0 ? 'positive' : 'warning',
          text: `${est ? '≈ ' : ''}${pctS(f.cagr)} a year${isX ? ` (XIRR from your transactions${f.sinceReportStart ? `; units held before ${f.costDate} valued at that day's NAV` : ''})` : est ? ` (estimated from your average cost, as if invested around ${f.costDate})` : ` over ${years.toFixed(1)} years`}: ${diff >= 0 ? `${pctS(diff)} above` : `${pctS(-diff)} below`} the ${pctS(hurdle, 0)} FD hurdle.`,
        });
        if (diff < 0 && f.invested) {
          const fdValue = isX && f.fdValueExact !== null ? f.fdValueExact : f.invested * Math.pow(1 + hurdle, rateYears);
          notes.push({ level: 'info', text: `An FD at ${pctS(hurdle, 0)}${isX ? ' with the same deposits on the same dates' : ''} would be worth about ${fmtInr(fdValue)} now, ${fmtInr(fdValue - f.value)} more than this fund.` });
        }
      }
      if (navVsAvg !== null) notes.push({ level: 'info', text: `NAV ${f.nav.toFixed(2)} is ${pctS(Math.abs(navVsAvg))} ${navVsAvg >= 0 ? 'above' : 'below'} your average cost of ${f.avgNav.toFixed(2)}.` });
      if (f.ltcg) notes.push({ level: 'info', text: `Long-term holding. Tax if redeemed today ≈ ${fmtInr(f.estTax)}${postTaxGain !== null ? `, leaving a post-tax gain of ${fmtInr(postTaxGain)}` : ''}.` });
      else if (ltcgDate) notes.push({ level: 'info', text: `Short-term until ${ltcgDate}. Redeeming before then is taxed as STCG (≈ ${fmtInr(f.estTax)} today).` });
      if (sameCategory && sameCategory.funds.length > 1) notes.push({ level: 'warning', text: `One of ${sameCategory.funds.length} ${f.category} funds you hold (${pctS(sameCategory.share, 0)} of MF together). Holdings likely overlap.` });
      if (share > 0.2) notes.push({ level: 'warning', text: `${pctS(share, 0)} of your mutual-fund portfolio sits in this one fund.` });

      return { ...f, share, pnl: pnlF, pnlPct, postTaxGain, postTaxCagr, navVsAvg, ltcgDate, verdict: v, notes };
    })
    .sort((a, b) => b.value - a.value);

  const lt = funds.filter((f) => f.ltcg);
  const soonLtcg = funds
    .filter((f) => !f.ltcg && f.days !== null && f.days >= 335 && f.days <= 365)
    .map((f) => ({ fund: f.short, date: f.date, value: f.value, daysToLtcg: 366 - f.days }));

  return {
    count: funds.length,
    hurdle,
    invested,
    value,
    pnl,
    pnlPct: pricedInvested ? pnl / pricedInvested : 0,
    weightedCagr: wSum ? wCagr / wSum : null,
    estimatedCount: funds.filter((f) => f.cagrBasis === 'estimate').length,
    xirrCount: funds.filter((f) => f.cagrBasis === 'xirr').length,
    ltcgValue: sum(lt, (f) => f.value),
    ltcgGain: sum(lt.filter((f) => !f.priceMissing), (f) => f.value - f.invested),
    stcgValue: value - sum(lt, (f) => f.value),
    estTax: sum(funds, (f) => f.estTax),
    belowHurdle: rows.filter((f) => f.verdict.label === 'Below FD').map((f) => f.short),
    missingPrices: funds.filter((f) => f.priceMissing).map((f) => f.short),
    categories,
    houses,
    funds: rows,
    soonLtcg,
  };
}

// ---------- PRS & EPF (Malaysia, MYR) ----------

export function retirementInsights(items) {
  if (!items.length) return null;
  const rows = items.map((r) => ({
    ...r,
    gain: r.value - r.invested,
    gainPct: r.invested ? (r.value - r.invested) / r.invested : null,
  }));
  const byKind = (k) => {
    const xs = rows.filter((r) => r.kind === k);
    return { invested: sum(xs, (r) => r.invested), value: sum(xs, (r) => r.value), valueINR: sum(xs, (r) => r.valueINR), investedINR: sum(xs, (r) => r.investedINR) };
  };
  return {
    items: rows,
    prs: byKind('PRS'),
    epf: byKind('EPF'),
    fx: rows.find((r) => r.fx !== 1)?.fx ?? null,
    totalINR: sum(rows, (r) => r.valueINR),
  };
}


// ---------- spending ----------

export function spendingInsights(txns) {
  const byCurrency = {};
  for (const t of txns) {
    const cur = (byCurrency[t.currency] ||= { months: {}, categories: new Set(), transactions: [] });
    cur.transactions.push(t);
    const m = (cur.months[t.month] ||= { month: t.month, categories: {}, credit: 0, debit: 0, creditByCategory: {}, lastDate: t.date });
    m.debit += t.debit;
    m.credit += t.credit;
    if (t.debit) m.categories[t.category] = (m.categories[t.category] || 0) + t.debit;
    if (t.credit) m.creditByCategory[t.category] = (m.creditByCategory[t.category] || 0) + t.credit;
    if (t.date > m.lastDate) m.lastDate = t.date;
    cur.categories.add(t.category);
  }
  const out = {};
  for (const [currency, v] of Object.entries(byCurrency)) {
    const months = Object.values(v.months).sort((a, b) => a.month.localeCompare(b.month));
    // The newest month is "partial" if its data stops before the 25th (bank export not yet complete).
    const last = months[months.length - 1];
    for (const m of months) m.partial = m === last && Number(m.lastDate.slice(8, 10)) < 25;
    // Newest first; `month` lets the UI filter without re-deriving it.
    const transactions = v.transactions
      .map(({ date, month, description, category, account, debit, credit }) => ({ date, month, description, category, account, debit, credit }))
      .sort((a, b) => b.date.localeCompare(a.date));
    out[currency] = { categories: [...v.categories].sort(), months, lastDate: last.lastDate, transactions };
  }
  return out;
}

/** Spend / income for a month, leaving out excluded categories (transfers, investments) on both sides. */
export function monthTotals(m, excluded) {
  let spend = 0;
  let income = 0;
  for (const [c, v] of Object.entries(m.categories)) if (!excluded.has(c)) spend += v;
  for (const [c, v] of Object.entries(m.creditByCategory)) if (!excluded.has(c)) income += v;
  return { spend, income };
}

// ---------- rule-based messages ----------

const pct = (x, d = 0) => `${(x * 100).toFixed(d)}%`;
const monthName = (ym) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function buildMessages({ netWorth, equity, mf, retirement, spending, rsu = null }, excludedCategories = []) {
  const msgs = [];
  const add = (level, area, text) => msgs.push({ level, area, text });

  if (netWorth) {
    const top = netWorth.allocation[0];
    if (top && top.share > 0.4) add('warning', 'Allocation', `${top.name} is ${pct(top.share)} of your net worth, your biggest concentration.`);
    const singleStock = netWorth.allocation.find((a) => /dell|rsu|espp/i.test(a.name));
    const rsuName = rsu ? `Your ${rsu.holdings.map((h) => h.name).join(' + ')} RSU (${rsu.shares.toLocaleString('en-IN')} shares)` : null;
    if (singleStock && singleStock.share > 0.1) add('warning', 'Allocation', `${rsuName || `${singleStock.name} (a single company)`} is ${pct(singleStock.share)} of net worth. Consider whether that concentration in one company is intended.`);
    const m = netWorth.changes.find((c) => c.label === '1 month' && c.available);
    if (m) add(m.abs >= 0 ? 'positive' : 'info', 'Net worth', `Net worth ${m.abs >= 0 ? 'grew' : 'fell'} ${pct(Math.abs(m.pct), 1)} over the last month.`);
    if (netWorth.allTimeHigh.fromHighPct < -0.03) add('info', 'Net worth', `You are ${pct(-netWorth.allTimeHigh.fromHighPct, 1)} below your high of ${netWorth.allTimeHigh.date}.`);
    else if (netWorth.allTimeHigh.date === netWorth.asOf) add('positive', 'Net worth', 'Net worth is at an all-time high in the log.');
    const mover = netWorth.allocation.filter((a) => a.change30d !== null).sort((a, b) => Math.abs(b.change30d) - Math.abs(a.change30d))[0];
    if (mover && mover.change30d) add('info', 'Net worth', `Biggest 30-day mover: ${mover.name} (${mover.change30d >= 0 ? '+' : '−'}₹${Math.round(Math.abs(mover.change30d)).toLocaleString('en-IN')}).`);
  }

  if (equity) {
    const big = equity.holdings[0];
    if (big && big.weight > 0.25) add('warning', 'Equity', `${big.name} is ${pct(big.weight)} of your direct equity.`);
    const loser = equity.topLosers[0];
    if (loser && loser.pnlPct < -0.15) add('warning', 'Equity', `${loser.name} is down ${pct(-loser.pnlPct)} from your average price. Review the thesis or consider tax-loss harvesting.`);
    const winner = equity.topWinners[0];
    if (winner) add('positive', 'Equity', `Best performer: ${winner.name}, up ${pct(winner.pnlPct)}.`);
  }

  if (mf) {
    if (mf.missingPrices.length) add('warning', 'Mutual funds', `No current NAV for ${mf.missingPrices.join(', ')}. The GOOGLEFINANCE lookup failed, so these are valued at cost.`);
    if (mf.soonLtcg.length) add('info', 'Mutual funds', `${mf.soonLtcg.length} fund(s) turn long-term within 30 days. Wait before redeeming them to avoid STCG.`);
    if (mf.funds[0] && mf.funds[0].share > 0.35) add('warning', 'Mutual funds', `${mf.funds[0].short} is ${pct(mf.funds[0].share)} of your MF portfolio.`);
    if (mf.weightedCagr !== null) add(mf.weightedCagr < mf.hurdle ? 'warning' : 'info', 'Mutual funds', `Your funds return ≈ ${pct(mf.weightedCagr, 1)} a year (value-weighted${mf.xirrCount ? `; ${mf.xirrCount} from your transactions` : ''}${mf.estimatedCount ? `; ${mf.estimatedCount} estimated from your average cost` : ''})${mf.weightedCagr < mf.hurdle ? `, below a ${pct(mf.hurdle)} fixed deposit` : ''}.`);
    if (mf.belowHurdle.length) add('warning', 'Mutual funds', `${mf.belowHurdle.length} of ${mf.count} funds return less than a ${pct(mf.hurdle)} FD after 1+ year: ${mf.belowHurdle.join(', ')}.`);
    const overlap = mf.categories.filter((c) => c.funds.length > 1 && c.name !== 'Other');
    for (const c of overlap) add('warning', 'Mutual funds', `You hold ${c.funds.length} ${c.name} funds (${pct(c.share)} of MF). They likely own many of the same stocks; consider consolidating.`);
    if (mf.estTax > 0) add('info', 'Mutual funds', `Estimated capital-gains tax if you redeemed everything today: ₹${Math.round(mf.estTax).toLocaleString('en-IN')} (from your sheet's tax columns).`);
  }

  if (retirement) {
    for (const r of retirement.items.filter((x) => x.kind === 'PRS' && x.cagr !== null)) add('info', 'PRS & EPF', `${r.holder ? r.holder + "'s " : ''}PRS fund returns ${pct(r.cagr, 1)} a year (${pct(r.gainPct ?? 0)} total since ${r.date}).`);
    const zeroEpf = retirement.items.filter((x) => x.kind === 'EPF' && !x.value);
    if (zeroEpf.length) add('info', 'PRS & EPF', `No EPF balance recorded for ${zeroEpf.map((x) => x.holder || x.fund).join(', ')}. Update the MutualFund tab if that's out of date.`);
  }

  if (spending && spending.INR) {
    const ex = new Set(excludedCategories);
    const complete = spending.INR.months.filter((m) => !m.partial);
    const spend = (m) => monthTotals(m, ex).spend;
    if (complete.length >= 4) {
      const last = complete[complete.length - 1];
      const prev3 = complete.slice(-4, -1);
      const avg = sum(prev3, spend) / prev3.length;
      const s = spend(last);
      const label = monthName(last.month);
      if (avg > 0) {
        const diff = s / avg - 1;
        if (Math.abs(diff) > 0.2) add(diff > 0 ? 'warning' : 'positive', 'Spending', `${label} spending was ${pct(Math.abs(diff))} ${diff > 0 ? 'above' : 'below'} your previous 3-month average.`);
      }
      const topCat = Object.entries(last.categories).filter(([c]) => !ex.has(c)).sort((a, b) => b[1] - a[1])[0];
      if (topCat) add('info', 'Spending', `Largest spending category in ${label}: ${topCat[0]}.`);
    }
  }
  for (const [cur, v] of Object.entries(spending || {})) {
    const ageDays = (Date.now() - Date.parse(v.lastDate)) / 86400000;
    if (ageDays > 45) add('info', 'Spending', `${cur} bank data was last updated ${v.lastDate}. Import newer statements to keep spending insights current.`);
  }

  const order = { warning: 0, positive: 1, info: 2 };
  return msgs.sort((a, b) => order[a.level] - order[b.level]);
}


