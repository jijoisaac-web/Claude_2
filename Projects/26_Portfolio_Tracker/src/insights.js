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
  };
}

// ---------- mutual funds ----------

export function mutualFundInsights(funds) {
  if (!funds.length) return null;
  const priced = funds.filter((f) => !f.priceMissing);
  const invested = sum(funds, (f) => f.invested);
  const value = sum(funds, (f) => f.value);
  const pricedInvested = sum(priced, (f) => f.invested);
  const pnl = sum(priced, (f) => f.value - f.invested);
  const rows = funds
    .map((f) => ({ ...f, pnl: f.priceMissing ? null : f.value - f.invested, pnlPct: f.priceMissing || !f.invested ? null : (f.value - f.invested) / f.invested, share: value ? f.value / value : 0 }))
    .sort((a, b) => b.value - a.value);

  // Value-weighted annualised return; funds held < 6 months are skipped (annualising a short
  // window exaggerates returns).
  let wSum = 0;
  let wCagr = 0;
  for (const f of priced) {
    let cagr = f.cagr;
    if (cagr === null && f.invested && f.days >= 180) cagr = Math.pow(f.value / f.invested, 365 / f.days) - 1;
    if (cagr === null || !Number.isFinite(cagr) || (f.days ?? 0) < 180) continue;
    wSum += f.value;
    wCagr += cagr * f.value;
  }

  const lt = funds.filter((f) => f.ltcg);
  const soonLtcg = funds
    .filter((f) => !f.ltcg && f.days !== null && f.days >= 335 && f.days <= 365)
    .map((f) => ({ fund: f.fund, date: f.date, value: f.value, daysToLtcg: 366 - f.days }));

  return {
    count: funds.length,
    invested,
    value,
    pnl,
    pnlPct: pricedInvested ? pnl / pricedInvested : 0,
    weightedCagr: wSum ? wCagr / wSum : null,
    ltcgValue: sum(lt, (f) => f.value),
    ltcgGain: sum(lt.filter((f) => !f.priceMissing), (f) => f.value - f.invested),
    stcgValue: value - sum(lt, (f) => f.value),
    estTax: sum(funds, (f) => f.estTax),
    missingPrices: funds.filter((f) => f.priceMissing).map((f) => f.fund),
    funds: rows,
    soonLtcg,
  };
}


// ---------- watchlist ----------

export function watchlistInsights(items) {
  const rows = items.map((w) => {
    let zone = 'Above buy zone';
    if (w.buyLow !== null && w.cmp < w.buyLow) zone = 'Below buy zone';
    else if (w.buyLow !== null && w.buyHigh !== null && w.cmp <= w.buyHigh) zone = 'In buy zone';
    else if (w.buyLow === null && w.buyHigh !== null && w.cmp <= w.buyHigh) zone = 'In buy zone';
    if (w.bear !== null && w.cmp <= w.bear) zone = 'At/below bear case';
    return {
      ...w,
      zone,
      upsideBase: w.base ? w.base / w.cmp - 1 : null,
      upsideBull: w.bull ? w.bull / w.cmp - 1 : null,
      downsideBear: w.bear ? w.bear / w.cmp - 1 : null,
      // Distance above the top of the buy zone (how much it needs to fall to become a buy)
      toBuyZone: w.buyHigh && w.cmp > w.buyHigh ? w.buyHigh / w.cmp - 1 : 0,
    };
  });
  const rank = { 'In buy zone': 0, 'Below buy zone': 1, 'At/below bear case': 2, 'Above buy zone': 3 };
  rows.sort((a, b) => rank[a.zone] - rank[b.zone] || (b.upsideBase ?? -9) - (a.upsideBase ?? -9));
  return { items: rows, inZone: rows.filter((r) => r.zone !== 'Above buy zone') };
}

// ---------- spending ----------

export function spendingInsights(txns) {
  const byCurrency = {};
  for (const t of txns) {
    const cur = (byCurrency[t.currency] ||= { months: {}, categories: new Set() });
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
    out[currency] = { categories: [...v.categories].sort(), months, lastDate: last.lastDate };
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

export function buildMessages({ netWorth, equity, mf, watchlist, spending }, excludedCategories = []) {
  const msgs = [];
  const add = (level, area, text) => msgs.push({ level, area, text });

  if (netWorth) {
    const top = netWorth.allocation[0];
    if (top && top.share > 0.4) add('warning', 'Allocation', `${top.name} is ${pct(top.share)} of your net worth, your biggest concentration.`);
    const singleStock = netWorth.allocation.find((a) => /dell|rsu|espp/i.test(a.name));
    if (singleStock && singleStock.share > 0.1) add('warning', 'Allocation', `${singleStock.name} (a single company) is ${pct(singleStock.share)} of net worth. Consider whether that concentration is intended.`);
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
    if (mf.missingPrices.length) add('warning', 'Mutual funds', `No current NAV for ${mf.missingPrices.length} fund(s) (${mf.missingPrices.join(', ')}). The GOOGLEFINANCE lookup failed, so they're valued at cost.`);
    if (mf.soonLtcg.length) add('info', 'Mutual funds', `${mf.soonLtcg.length} fund(s) turn long-term within 30 days. Wait before redeeming them to avoid STCG.`);
    if (mf.funds[0] && mf.funds[0].share > 0.35) add('warning', 'Mutual funds', `${mf.funds[0].fund} is ${pct(mf.funds[0].share)} of your MF portfolio.`);
    if (mf.weightedCagr !== null) add('info', 'Mutual funds', `Value-weighted annualised return across funds ≈ ${pct(mf.weightedCagr, 1)} a year.`);
    const laggard = mf.funds.filter((f) => f.cagr !== null && (f.days ?? 0) >= 365).sort((a, b) => a.cagr - b.cagr)[0];
    if (laggard && laggard.cagr < 0.06) add('warning', 'Mutual funds', `${laggard.fund} has returned ${pct(laggard.cagr, 1)} a year over ${((laggard.days || 0) / 365).toFixed(1)} years, below a fixed deposit. Worth reviewing.`);
    if (mf.estTax > 0) add('info', 'Mutual funds', `Estimated capital-gains tax if you redeemed everything today: ₹${Math.round(mf.estTax).toLocaleString('en-IN')} (from your sheet's tax columns).`);
  }

  if (watchlist && watchlist.inZone.length) {
    const names = watchlist.inZone.slice(0, 4).map((w) => w.name).join(', ');
    add('positive', 'Watchlist', `${watchlist.inZone.length} watchlist stock(s) are in or below their buy zone: ${names}.`);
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


