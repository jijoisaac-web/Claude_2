import { lineChart, hBars, segBar, columns, esc } from './charts.js';
import { readXlsx, casPayload } from './xlsx.js';
import { loadHoldings, analyseHoldings } from './holdings.js';

const $ = (id) => document.getElementById(id);
let DATA = null;
const state = { range: '1Y', currency: 'INR', month: null, txCategory: '' };

// ---------- formatting ----------

const SYM = { INR: '₹', MYR: 'RM ' };
function money(v, cur = 'INR', compact = false) {
  if (v === null || v === undefined || !Number.isFinite(v)) return '–';
  const sign = v < 0 ? '−' : '';
  const a = Math.abs(v);
  const s = SYM[cur] ?? '';
  if (compact) {
    if (cur === 'INR') {
      if (a >= 1e7) return `${sign}${s}${(a / 1e7).toFixed(a >= 1e8 ? 1 : 2)} Cr`;
      if (a >= 1e5) return `${sign}${s}${(a / 1e5).toFixed(1)} L`;
    } else if (a >= 1e6) return `${sign}${s}${(a / 1e6).toFixed(2)}M`;
    if (a >= 1e3) return `${sign}${s}${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}K`;
    return `${sign}${s}${Math.round(a)}`;
  }
  return `${sign}${s}${Math.round(a).toLocaleString(cur === 'INR' ? 'en-IN' : 'en-MY')}`;
}
const inr = (v, compact) => money(v, 'INR', compact);
const pct = (v, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(d)}%`);
const pctPlain = (v, d = 1) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(d)}%`);
const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'muted');
const arrow = (v) => (v > 0 ? '▲' : v < 0 ? '▼' : '');
const monthLabel = (ym) => new Date(ym + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

const tile = (label, value, delta = '', deltaCls = '') =>
  `<div class="tile"><div class="label">${esc(label)}</div><div class="value">${value}</div>${delta ? `<div class="delta ${deltaCls}">${delta}</div>` : ''}</div>`;

function table(headers, rows) {
  return `<table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
}

// ---------- sections ----------

const LEVEL_LABEL = { warning: 'Watch', positive: 'Good', info: 'Note' };
function renderMessages() {
  const msgs = DATA.messages || [];
  $('messages').innerHTML = msgs.length
    ? msgs.map((m) => `<li><span class="badge ${m.level}"><span class="dot"></span>${LEVEL_LABEL[m.level]}</span><span class="area">${esc(m.area)}</span><span>${esc(m.text)}</span></li>`).join('')
    : '<li class="empty">No insights yet.</li>';
}

function renderNetWorth() {
  const nw = DATA.netWorth;
  if (!nw) { $('nw-hero').textContent = 'No data'; return; }
  $('nw-hero').textContent = inr(nw.total);
  $('nw-sub').textContent = `As of ${nw.asOf} · from History_Log_2`;
  const tiles = nw.changes.map((c) =>
    c.available ? tile(c.label, `<span class="${cls(c.abs)}">${arrow(c.abs)} ${inr(Math.abs(c.abs), true)}</span>`, pct(c.pct), cls(c.abs)) : tile(c.label, '<span class="muted">–</span>', 'not enough history', 'muted'),
  );
  tiles.push(tile('From all-time high', pct(nw.allTimeHigh.fromHighPct), `High ${inr(nw.allTimeHigh.value, true)} on ${nw.allTimeHigh.date}`, 'muted'));
  if (nw.maxDrawdown.pct < 0) tiles.push(tile('Max drawdown', `<span class="down">${pct(nw.maxDrawdown.pct)}</span>`, `${nw.maxDrawdown.peakDate} → ${nw.maxDrawdown.troughDate}`, 'muted'));
  $('nw-tiles').innerHTML = tiles.join('');

  const ranges = { '1M': 30, '3M': 91, '6M': 182, '1Y': 365, All: Infinity };
  $('nw-range').innerHTML = Object.keys(ranges).map((k) => `<button class="seg" data-range="${k}" aria-pressed="${state.range === k}">${k}</button>`).join('');
  $('nw-range').querySelectorAll('button').forEach((b) => (b.onclick = () => { state.range = b.dataset.range; renderNetWorth(); }));

  const lastDate = Date.parse(nw.asOf);
  const days = ranges[state.range];
  const series = nw.series.filter((p) => lastDate - Date.parse(p.date) <= days * 86400000).map((p) => ({ date: p.date, value: p.total }));
  lineChart($('nw-chart'), series, { format: inr, label: 'Net worth' });
}

const SLOTS = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s6', '--s7'];
const INK = { '--s4': '#0b0b0b' }; // yellow needs dark ink
function foldOther(items, max = 7) {
  if (items.length <= max) return items;
  const keep = items.slice(0, max - 1);
  const rest = items.slice(max - 1);
  return [...keep, { name: 'Other', value: rest.reduce((a, r) => a + r.value, 0), share: rest.reduce((a, r) => a + r.share, 0), change30d: rest.reduce((a, r) => a + (r.change30d || 0), 0), members: rest.map((r) => r.name) }];
}

function renderAllocation() {
  const nw = DATA.netWorth;
  if (!nw) return;
  // The history's Equity column is Indian stocks only; say so when US stocks are also held.
  // RSUs are their own entity: the history's DELL column shows as "Dell RSU", and Equity is India-only.
  const rsuT = (DATA.rsu?.holdings || []).map((h) => h.ticker.toUpperCase());
  const eqName = (n) => {
    if (n === 'Equity' && (DATA.rsu || DATA.equity?.foreign?.length)) return 'Equity (India)';
    const t = rsuT.find((x) => new RegExp(`^${x}\\b`, 'i').test(n));
    return t ? `${t.charAt(0) + t.slice(1).toLowerCase()} RSU` : n;
  };
  const items = foldOther(nw.allocation.map((a) => ({ ...a, name: eqName(a.name) }))).map((a, i) => {
    const slot = a.name === 'Other' ? null : SLOTS[i];
    return { ...a, label: a.name, color: slot ? `var(${slot})` : 'var(--other)', ink: slot && INK[slot] };
  });
  segBar($('alloc-chart'), items, { format: inr });
  $('alloc-legend').innerHTML = items
    .map((a) => `<span class="item"><span class="sw" style="background:${a.color}"></span>${esc(a.name)} <span class="val">${pctPlain(a.share)} · ${inr(a.value, true)}</span></span>`)
    .join('');
  const rows = nw.allocation.map((a) => [esc(eqName(a.name)), inr(a.value), pctPlain(a.share), a.change30d === null ? '–' : `<span class="${cls(a.change30d)}">${a.change30d >= 0 ? '+' : '−'}${inr(Math.abs(a.change30d))}</span>`]);
  for (const l of nw.liabilities) rows.push([`${esc(l.name)} (liability)`, `<span class="down">${inr(l.value)}</span>`, '', '']);
  $('alloc-table').innerHTML = table(['Asset class', 'Value', 'Share', '30-day change'], rows);
}

const priceFmt = (v, cur) => (cur === 'USD' ? '$' + v.toFixed(2) : v.toFixed(2));
function renderRsu() {
  const r = DATA.rsu;
  const sec = $('rsu');
  sec.hidden = !r;
  document.querySelector('nav.tabs a[href="#rsu"]').hidden = !r;
  if (!r) return;
  const main = r.holdings[0];
  const nw = (DATA.netWorth?.allocation || []).reduce((a, x) => a + x.value, 0);
  const names = r.holdings.map((h) => h.ticker.charAt(0) + h.ticker.slice(1).toLowerCase()).join(' + ');
  $('rsu-title').textContent = `${names} RSU`;
  document.querySelector('nav.tabs a[href="#rsu"]').textContent = `${names} RSU`;
  const usd = (v) => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $('rsu-sub').textContent = `${r.holdings.map((h) => `${h.shares.toLocaleString('en-IN')} ${h.name} shares`).join(', ')} held as restricted stock units, kept apart from your direct equity. Valued at ${usd(main.price)} a share and today's rate of ₹${main.fx.toFixed(2)} per $. Cost is the sheet's average (${usd(main.costPerShare)}), usually the market value when the shares vested.`;
  $('rsu-tiles').innerHTML = [
    tile('Shares', r.shares.toLocaleString('en-IN'), r.holdings.map((h) => `${h.ticker} · ${h.exchange}`).join(', '), 'muted'),
    tile('Value', inr(r.value, true), `${usd(r.holdings.reduce((a, h) => a + h.nativeValue, 0))}`, 'muted'),
    tile('Gain since vesting', `<span class="${cls(r.value - r.cost)}">${inr(r.value - r.cost, true)}</span>`, r.cost ? pct(r.value / r.cost - 1, 0) : '', cls(r.value - r.cost)),
    tile('Share of net worth', nw ? pctPlain(r.value / nw, 1) : '–', 'a single company', nw && r.value / nw > 0.1 ? 'down' : 'muted'),
  ].join('');
  $('rsu-table').innerHTML = table(
    ['Company', 'Shares', 'Price', 'Cost / share', 'Value ($)', 'Value (₹)', 'Gain (₹)', 'Gain %'],
    r.holdings.map((h) => [
      `${esc(h.name)} <span class="muted">${esc(h.ticker)}</span>`,
      h.shares.toLocaleString('en-IN'),
      usd(h.price),
      usd(h.costPerShare),
      usd(h.nativeValue),
      inr(h.value),
      `<span class="${cls(h.gain)}">${inr(h.gain)}</span>`,
      `<span class="${cls(h.gain)}">${pct(h.gainPct, 0)}</span>`,
    ]),
  );
}

function renderEquity() {
  const eq = DATA.equity;
  if (!eq) { $('eq-tiles').innerHTML = '<div class="empty">No equity data</div>'; return; }
  const fx = (eq.foreign || []).map((f) => `${f.ticker} in ₹ at today's ${f.currency} rate of ₹${f.fx.toFixed(2)}`);
  $('eq-sub').textContent = `Direct stocks from the Equity tab (open positions only${DATA.rsu ? '; RSUs are shown separately above' : ''})${fx.length ? `. ${fx.join('; ')}` : ''}.`;
  $('eq-tiles').innerHTML = [
    tile('Current value', inr(eq.current, true)),
    tile('Invested', inr(eq.invested, true)),
    tile('Unrealised P/L', `<span class="${cls(eq.pnl)}">${inr(eq.pnl, true)}</span>`, pct(eq.pnlPct), cls(eq.pnl)),
    tile('Holdings', String(eq.count), `Top 3 = ${pctPlain(eq.top3Weight, 0)} of equity`, 'muted'),
  ].join('');
  const byPnl = [...eq.holdings].sort((a, b) => b.pnl - a.pnl);
  hBars($('eq-pnl'), byPnl.map((h) => ({
    label: h.name,
    value: h.pnl,
    tip: `<div class="t-title">${esc(h.name)} (${esc(h.ticker)})</div><div class="t-value">${esc(inr(h.pnl))} · ${esc(pct(h.pnlPct))}</div><div>Avg ${esc(priceFmt(h.avg, h.currency))} → LTP ${esc(priceFmt(h.ltp, h.currency))}</div>`,
  })), { format: inr, diverging: true });
  const capItems = eq.capSplit.map((c, i) => ({ label: c.name, value: c.value, color: `var(${SLOTS[i] || '--other'})`, ink: INK[SLOTS[i]] }));
  segBar($('eq-cap'), capItems, { format: inr });
  $('eq-cap-legend').innerHTML = capItems.map((c, i) => `<span class="item"><span class="sw" style="background:${c.color}"></span>${esc(c.label)} <span class="val">${pctPlain(eq.capSplit[i].share)}</span></span>`).join('');
  $('eq-table').innerHTML = table(
    ['Stock', 'Qty', 'Avg', 'LTP', 'Invested', 'Current', 'P/L', 'P/L %', 'Weight', 'Cap'],
    eq.holdings.map((h) => [
      `${esc(h.name)} <span class="muted">${esc(h.ticker)}</span>`,
      h.qty.toLocaleString('en-IN'),
      priceFmt(h.avg, h.currency),
      priceFmt(h.ltp, h.currency),
      inr(h.invested),
      inr(h.current),
      `<span class="${cls(h.pnl)}">${inr(h.pnl)}</span>`,
      `<span class="${cls(h.pnl)}">${pct(h.pnlPct)}</span>`,
      pctPlain(h.weight),
      esc(h.mcap),
    ]),
  );
}

function renderMF() {
  const mf = DATA.mutualFunds;
  if (!mf) { $('mf-tiles').innerHTML = '<div class="empty">No mutual fund data</div>'; return; }
  $('mf-hurdle').textContent = pctPlain(mf.hurdle, 0);
  const priced = (f) => !f.priceMissing;
  $('mf-tiles').innerHTML = [
    tile('Current value', inr(mf.value, true), `${mf.count} funds${mf.missingPrices.length ? ` · ${mf.missingPrices.length} at cost` : ''}`, 'muted'),
    tile('Invested', inr(mf.invested, true)),
    tile('Unrealised gain', `<span class="${cls(mf.pnl)}">${inr(mf.pnl, true)}</span>`, pct(mf.pnlPct), cls(mf.pnl)),
    tile('Annualised (value-weighted)', mf.weightedCagr === null ? '–' : `<span class="${mf.weightedCagr < mf.hurdle ? 'down' : 'up'}">${pctPlain(mf.weightedCagr)}</span>`, `FD hurdle ${pctPlain(mf.hurdle, 0)}`, 'muted'),
    tile('Funds below FD', `${mf.belowHurdle.length} of ${mf.count}`, 'held 1+ year', 'muted'),
    tile('Tax if redeemed today', inr(mf.estTax, true), `LT value ${inr(mf.ltcgValue, true)}`, 'muted'),
  ].join('');

  // CAGR by fund against the FD hurdle
  const withCagr = mf.funds.filter((f) => f.cagr !== null).sort((a, b) => b.cagr - a.cagr);
  hBars($('mf-cagr'), withCagr.map((f) => ({
    label: f.short,
    value: f.cagr,
    tip: `<div class="t-title">${esc(f.short)}</div><div class="t-value">${esc(pctPlain(f.cagr))} a year</div><div>${esc(f.verdict.label)} · held ${esc(((f.days || 0) / 365).toFixed(1))}y</div>`,
  })), { format: (v) => pctPlain(v), diverging: true, labelWidth: 170, refLine: { value: mf.hurdle, label: `FD ${pctPlain(mf.hurdle, 0)}` } });

  // Category split (part-to-whole) and fund-house split
  const catItems = foldOther(mf.categories.map((c) => ({ ...c, change30d: null })), 6).map((c, i) => ({ label: c.name, value: c.value, share: c.share, color: c.name === 'Other' ? 'var(--other)' : `var(${SLOTS[i]})`, ink: INK[SLOTS[i]], n: c.funds ? c.funds.length : c.members?.length }));
  segBar($('mf-cat'), catItems, { format: inr });
  $('mf-cat-legend').innerHTML = catItems.map((c) => `<span class="item"><span class="sw" style="background:${c.color}"></span>${esc(c.label)} <span class="val">${pctPlain(c.share, 0)} · ${c.n} fund${c.n === 1 ? '' : 's'}</span></span>`).join('');
  hBars($('mf-house'), mf.houses.map((hh) => ({ label: hh.name, value: hh.value, tip: `<div class="t-title">${esc(hh.name)}</div><div class="t-value">${esc(inr(hh.value))} · ${esc(pctPlain(hh.share))}</div><div>${esc(hh.funds.join(', '))}</div>` })), { format: (v, c) => inr(v, true), labelWidth: 120 });

  // One card per fund
  const NOTE = { warning: 'warning', positive: 'positive', info: 'info' };
  $('mf-cards').innerHTML = mf.funds.map((f) => {
    const metrics = [
      ['Invested', inr(f.invested)],
      ['Avg cost → NAV', f.avgNav && f.nav ? `${f.avgNav.toFixed(2)} → ${f.nav.toFixed(2)}` : '–'],
      [f.cagrBasis === 'xirr' ? 'XIRR (your transactions)' : f.cagrBasis === 'estimate' ? 'Annualised (est.)' : 'Annualised (CAGR)', f.cagr === null ? '–' : f.cagrBasis === 'xirr' ? pctPlain(f.cagr) : f.cagrBasis === 'estimate' ? `<span title="Estimated from your average cost: as if invested around ${esc(f.costDate)}. The sheet's CAGR (${f.sheetCagr === null ? '–' : pctPlain(f.sheetCagr)}) assumes everything was invested on the first-buy date.">≈ ${pctPlain(f.cagr)}</span>` : pctPlain(f.cagr)],
      ['Post-tax CAGR', f.postTaxCagr === null ? '–' : pctPlain(f.postTaxCagr)],
      ['Held', f.days === null ? '–' : `${((f.days || 0) / 365).toFixed(1)} years (since ${f.date || '–'})`],
      ['Tax if redeemed', inr(f.estTax)],
      ['Share of MF', pctPlain(f.share)],
    ];
    return `<article class="fund-card">
      <div class="fc-head">
        <div>
          <div class="fc-name" title="${esc(f.fund)}">${esc(f.short)}</div>
          <div class="chips" style="margin-top:6px">
            <span class="chip">${esc(f.category)}</span><span class="chip">${esc(f.house)}</span>
            <span class="chip">${f.ltcg ? 'Long-term' : 'Short-term'}</span>${f.sip ? '<span class="chip">SIP</span>' : ''}
          </div>
        </div>
        <span class="badge ${f.verdict.level}"><span class="dot"></span>${esc(f.verdict.label)}</span>
      </div>
      <div class="fc-value">
        <span class="big">${inr(f.value)}</span>
        ${priced(f) ? `<span class="${cls(f.pnl)}">${f.pnl >= 0 ? '+' : '−'}${inr(Math.abs(f.pnl))} (${pct(f.pnlPct)})</span>` : '<span class="muted">no NAV, shown at cost</span>'}
      </div>
      <dl>${metrics.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join('')}</dl>
      <ul>${f.notes.map((n) => `<li><span class="dot ${NOTE[n.level] || 'info'}"></span><span>${esc(n.text)}</span></li>`).join('')}</ul>
    </article>`;
  }).join('');

  $('mf-table').innerHTML = table(
    ['Fund', 'Category', 'Verdict', 'Invested', 'Value', 'Gain', 'Gain %', 'Return / yr', 'Post-tax', 'Share', 'Held', 'Tax if sold'],
    mf.funds.map((f) => [
      `<span title="${esc(f.fund)}">${esc(f.short)}</span>`,
      esc(f.category),
      `<span class="badge ${f.verdict.level}"><span class="dot"></span>${esc(f.verdict.label)}</span>`,
      inr(f.invested),
      inr(f.value),
      priced(f) ? `<span class="${cls(f.pnl)}">${inr(f.pnl)}</span>` : '–',
      priced(f) ? `<span class="${cls(f.pnl)}">${pct(f.pnlPct)}</span>` : '–',
      f.cagr === null ? '–' : `<span title="${f.cagrBasis === 'xirr' ? 'XIRR from your transactions' : f.cagrBasis === 'estimate' ? 'Estimated from your average cost' : 'From the sheet'}">${f.cagrBasis === 'estimate' ? '≈ ' : ''}${pctPlain(f.cagr)}</span>`,
      f.postTaxCagr === null ? '–' : pctPlain(f.postTaxCagr),
      pctPlain(f.share),
      f.days === null ? '–' : `${(f.days / 365).toFixed(1)}y ${f.ltcg ? 'LT' : 'ST'}`,
      inr(f.estTax),
    ]),
  );
  $('mf-soon').innerHTML = mf.soonLtcg.length
    ? `<h3 class="sub" style="margin:16px 0 8px">Turning long-term within 30 days</h3>${table(['Fund', 'Since', 'Value', 'Days to LTCG'], mf.soonLtcg.map((l) => [esc(l.fund), esc(l.date || '–'), inr(l.value), l.daysToLtcg]))}`
    : '';
}

function renderRetirement() {
  const r = DATA.retirement;
  if (!r) { $('ret-tiles').innerHTML = '<div class="empty">No PRS / EPF data found in the MutualFund tab</div>'; $('ret-table').innerHTML = ''; return; }
  const myr = (v) => money(v, 'MYR');
  $('ret-sub').textContent = `PRS and EPF blocks of the MutualFund tab. Values in MYR; INR at ₹${r.fx ? r.fx.toFixed(2) : '–'} per RM (the rate your sheet uses).`;
  $('ret-tiles').innerHTML = [
    tile('PRS value', myr(r.prs.value), `${inr(r.prs.valueINR, true)} · gain ${myr(r.prs.value - r.prs.invested)}`, 'muted'),
    tile('PRS contributed', myr(r.prs.invested), r.prs.invested ? pct(r.prs.value / r.prs.invested - 1) + ' total return' : '', r.prs.value >= r.prs.invested ? 'up' : 'down'),
    tile('EPF balance', myr(r.epf.value), inr(r.epf.valueINR, true), 'muted'),
    tile('Total (INR)', inr(r.totalINR, true), 'PRS + EPF', 'muted'),
  ].join('');
  $('ret-table').innerHTML = table(
    ['Holding', 'Holder', 'Type', 'Since', 'Monthly', 'Contributed', 'Value', 'Gain', 'Return', 'CAGR', 'Value (INR)'],
    r.items.map((x) => [
      `<span title="${esc(x.fund)}">${esc(x.kind === 'EPF' ? 'EPF (KWSP)' : x.short)}</span>`,
      esc(x.holder || '–'),
      esc(x.kind),
      esc(x.date || '–'),
      x.kind === 'PRS' && x.sipAmount > 1 ? myr(x.sipAmount) : '–',
      myr(x.invested),
      x.value ? myr(x.value) : '<span class="muted">no balance recorded</span>',
      x.kind === 'EPF' ? '<span class="muted">not tracked</span>' : `<span class="${cls(x.gain)}">${myr(x.gain)}</span>`,
      x.kind === 'EPF' || x.gainPct === null ? '–' : `<span class="${cls(x.gain)}">${pct(x.gainPct)}</span>`,
      x.kind === 'EPF' || x.cagr === null ? '–' : pctPlain(x.cagr),
      inr(x.valueINR),
    ]),
  );
}

// ----- spending -----

const exclKey = (cur) => `excludedCategories:${cur}`;
function getExcluded(cur) {
  const saved = localStorage.getItem(exclKey(cur));
  return new Set(saved ? JSON.parse(saved) : DATA.defaultExcludedCategories || []);
}
function renderSpending() {
  const sp = DATA.spending || {};
  const currencies = Object.keys(sp);
  if (!currencies.length) { $('sp-tiles').innerHTML = '<div class="empty">No transactions found</div>'; return; }
  if (!sp[state.currency]) state.currency = currencies[0];
  const cur = state.currency;
  const data = sp[cur];
  const ex = getExcluded(cur);
  const fmt = (v, c) => money(v, cur, c);

  $('sp-currency').innerHTML = currencies.length > 1
    ? currencies.map((c) => `<button class="seg" data-cur="${c}" aria-pressed="${c === cur}">${c}</button>`).join('')
    : '';
  $('sp-currency').querySelectorAll('button').forEach((b) => (b.onclick = () => { state.currency = b.dataset.cur; state.month = null; renderSpending(); }));

  const months = data.months;
  // Default to the last complete month; the newest month is flagged "partial" when its data stops early.
  if (!state.month || !months.find((m) => m.month === state.month)) {
    const last = months[months.length - 1];
    state.month = last.partial && months.length > 1 ? months[months.length - 2].month : last.month;
  }
  $('sp-month').innerHTML = [...months].reverse().map((m) => `<option value="${m.month}" ${m.month === state.month ? 'selected' : ''}>${monthLabel(m.month)}${m.partial ? ` (to ${m.lastDate.slice(8)}th)` : ''}</option>`).join('');
  $('sp-month').onchange = (e) => { state.month = e.target.value; state.txCategory = ''; renderSpending(); };

  // Excluded categories (transfers, investments) count as neither spend nor income.
  const sumEx = (obj) => Object.entries(obj).reduce((a, [c, v]) => a + (ex.has(c) ? 0 : v), 0);
  const spend = (m) => sumEx(m.categories);
  const idx = months.findIndex((m) => m.month === state.month);
  const m = months[idx];
  const s = spend(m);
  const prev = months.slice(Math.max(0, idx - 3), idx);
  const avg = prev.length ? prev.reduce((a, x) => a + spend(x), 0) / prev.length : null;
  const flows = months.map(cashFlow);
  const f = flows[idx];
  const parts = (obj) => Object.entries(obj).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const brief = (obj) => parts(obj).slice(0, 2).map(([k, v]) => `${k} ${fmt(v, true)}`).join(' · ');

  $('sp-tiles').innerHTML = [
    tile('Income received', fmt(f.incomeTotal, true), brief(f.income) || 'none this month', 'muted'),
    tile('Invested', fmt(f.investTotal, true), brief(f.invest) || 'none this month', 'muted'),
    tile('Came back from investments', fmt(f.backTotal, true), brief(f.back) || 'FD maturities, sales, redemptions', 'muted'),
    tile('Spend', fmt(s, true), avg ? `${pct(s / avg - 1, 0)} vs prior 3-mo avg` : 'excl. transfers & investments', avg ? (s > avg ? 'down' : 'up') : 'muted'),
  ].join('');

  const pick = (it) => { state.month = it.month; state.txCategory = ''; renderSpending(); };
  const tipFor = (title, obj, total) => `<div class="t-title">${esc(title)}</div><div class="t-value">${esc(fmt(total))}</div>${parts(obj).map(([k, v]) => `<div class="muted">${esc(k)}: ${esc(fmt(v))}</div>`).join('')}`;
  columns($('sp-income'), months.map((x, i) => ({ label: monthLabel(x.month), value: flows[i].incomeTotal, active: x.month === state.month, month: x.month, tip: tipFor(`Income · ${monthLabel(x.month)}`, flows[i].income, flows[i].incomeTotal) })), { format: fmt, onClick: pick });
  columns($('sp-invest'), months.map((x, i) => ({ label: monthLabel(x.month), value: flows[i].investTotal, active: x.month === state.month, month: x.month, tip: tipFor(`Invested · ${monthLabel(x.month)}`, flows[i].invest, flows[i].investTotal) })), { format: fmt, onClick: pick });

  // Month-by-month table: only the income and investment types that actually occur.
  const used = (key) => [...new Set(flows.flatMap((x) => Object.keys(x[key]).filter((k) => x[key][k] > 0)))];
  const order = (names, ref) => names.sort((a, b) => ref.indexOf(a) - ref.indexOf(b));
  const incCols = order(used('income'), [...INCOME_TYPES.map(([n]) => n), 'Other']);
  const invCols = order(used('invest'), INVEST_TYPES.map(([n]) => n));
  const cell = (v) => (v ? fmt(v, true) : '<span class="muted">–</span>');
  const sum = (fn) => flows.reduce((a, x) => a + fn(x), 0);
  const head = ['Month', ...incCols, 'Income', ...invCols, 'Invested', 'Came back', 'Spend'];
  const rowCells = (x, sp) => [
    ...incCols.map((c) => cell(x.income[c])), `<b>${cell(x.incomeTotal)}</b>`,
    ...invCols.map((c) => cell(x.invest[c])), `<b>${cell(x.investTotal)}</b>`,
    cell(x.backTotal), cell(sp),
  ];
  const totalFlow = {
    income: Object.fromEntries(incCols.map((c) => [c, sum((x) => x.income[c] || 0)])),
    invest: Object.fromEntries(invCols.map((c) => [c, sum((x) => x.invest[c] || 0)])),
    incomeTotal: sum((x) => x.incomeTotal), investTotal: sum((x) => x.investTotal), backTotal: sum((x) => x.backTotal),
  };
  $('sp-flow').innerHTML = `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${[...months].map((x, i) => ({ x, i })).reverse()
    .map(({ x, i }) => `<tr data-month="${x.month}" class="${x.month === state.month ? 'active' : ''}"><td>${monthLabel(x.month)}${x.partial ? ' <span class="muted">(part)</span>' : ''}</td>${rowCells(flows[i], spend(x)).map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody><tfoot><tr><td>Total</td>${rowCells(totalFlow, months.reduce((a, x) => a + spend(x), 0)).map((c) => `<td>${c}</td>`).join('')}</tr></tfoot></table>`;
  $('sp-flow').querySelectorAll('tr[data-month]').forEach((tr) => (tr.onclick = () => pick({ month: tr.dataset.month })));

  const cats = Object.entries(m.categories).filter(([c]) => !ex.has(c)).sort((a, b) => b[1] - a[1]);
  $('sp-cat-title').textContent = `Spend by category: ${monthLabel(state.month)}`;
  hBars($('sp-cats'), cats.map(([c, v]) => ({ label: c, value: v, tip: `<div class="t-title">${esc(c)}</div><div class="t-value">${esc(fmt(v))} · ${esc(pctPlain(s ? v / s : 0))}</div><div class="muted">Click to show its biggest transactions</div>` })), {
    format: fmt,
    onClick: (it) => { state.txCategory = it.label; renderTopTransactions(); },
  });

  renderTopTransactions();

  $('sp-exclude').innerHTML = data.categories.map((c) => `<label><input type="checkbox" value="${esc(c)}" ${ex.has(c) ? 'checked' : ''}/>${esc(c)}</label>`).join('');
  $('sp-exclude').querySelectorAll('input').forEach((inp) => (inp.onchange = () => {
    const set = getExcluded(cur);
    inp.checked ? set.add(inp.value) : set.delete(inp.value);
    localStorage.setItem(exclKey(cur), JSON.stringify([...set]));
    renderSpending();
  }));
}

// Bank categories grouped into what the money was. Anything else credited counts as "Other" income,
// except own-account transfers.
const INCOME_TYPES = [
  ['Salary', ['Salary']],
  ['FD interest', ['FD Interest']],
  ['Savings interest', ['Savings Interest']],
  ['Dividends', ['Dividend']],
  ['Tax refund', ['Tax Refund']],
];
const BACK_TYPES = [
  ['FD matured', ['FD:Auto Redeem', 'Fixed Deposit NEW']],
  ['Shares sold', ['Equity']],
  ['MF redeemed', ['Mutual Fund']],
];
const INVEST_TYPES = [
  ['Mutual funds', ['Mutual Fund']],
  ['Shares', ['Equity']],
  ['Fixed deposits', ['Fixed Deposit NEW']],
  ['PRS', ['PRS']],
];
const TRANSFER_CATS = new Set(['Fund Transfer', 'Transfer', 'India Conversion', 'Savings']);
const typeOf = (types, cat) => types.find(([, cats]) => cats.includes(cat))?.[0] || null;

/** A month's credits and debits -> income by type, investments by type, and money back from investments. */
function cashFlow(m) {
  const income = {};
  const back = {};
  const invest = {};
  let transfersIn = 0;
  for (const [c, v] of Object.entries(m.creditByCategory || {})) {
    const b = typeOf(BACK_TYPES, c);
    if (b) back[b] = (back[b] || 0) + v;
    else if (TRANSFER_CATS.has(c)) transfersIn += v;
    else {
      const k = typeOf(INCOME_TYPES, c) || 'Other';
      income[k] = (income[k] || 0) + v;
    }
  }
  for (const [c, v] of Object.entries(m.categories || {})) {
    const k = typeOf(INVEST_TYPES, c);
    if (k) invest[k] = (invest[k] || 0) + v;
  }
  const total = (o) => Object.values(o).reduce((a, v) => a + v, 0);
  return { income, back, invest, transfersIn, incomeTotal: total(income), backTotal: total(back), investTotal: total(invest) };
}

/** The selected month's biggest transactions, money in and out (optionally one category). */
function renderTopTransactions() {
  const data = (DATA.spending || {})[state.currency];
  if (!data) { $('tx-top').innerHTML = ''; return; }
  const inMonth = data.transactions.filter((t) => t.month === state.month);
  if (state.txCategory && !inMonth.some((t) => t.category === state.txCategory)) state.txCategory = '';
  const rows = inMonth.filter((t) => !state.txCategory || t.category === state.txCategory);
  const day = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  const label = (t) => (t.credit
    ? typeOf(BACK_TYPES, t.category) || (TRANSFER_CATS.has(t.category) ? 'Own transfer' : typeOf(INCOME_TYPES, t.category) || t.category)
    : typeOf(INVEST_TYPES, t.category) ? `Invested: ${typeOf(INVEST_TYPES, t.category)}` : t.category);
  const top = (key) => rows.filter((t) => t[key] > 0).sort((a, b) => b[key] - a[key]).slice(0, 5);
  const list = (items, key, sign) => (items.length
    ? `<table><tbody>${items.map((t) => `<tr><td>${day(t.date)}</td><td class="desc">${esc(t.description)}<div class="muted">${esc(label(t))}</div></td><td class="${sign > 0 ? 'up' : ''}">${sign > 0 ? '+' : '−'}${money(t[key], state.currency)}</td></tr>`).join('')}</tbody></table>`
    : '<div class="empty" style="padding:12px">None</div>');
  $('tx-top-title').innerHTML = `Biggest transactions: ${monthLabel(state.month)}${state.txCategory ? ` · ${esc(state.txCategory)} <button class="linkish" id="tx-clear">show all</button>` : ''}`;
  $('tx-top').innerHTML = `<h4 class="block-title">Money in</h4>${list(top('credit'), 'credit', 1)}<h4 class="block-title">Money out</h4>${list(top('debit'), 'debit', -1)}`;
  const clear = $('tx-clear');
  if (clear) clear.onclick = () => { state.txCategory = ''; renderTopTransactions(); };
}

// ---------- hero & ticker ----------

function compactInr(v) {
  const a = Math.abs(v);
  if (a >= 1e7) return { num: (v / 1e7).toFixed(2), unit: 'Cr' };
  if (a >= 1e5) return { num: (v / 1e5).toFixed(1), unit: 'L' };
  return { num: Math.round(v).toLocaleString('en-IN'), unit: '' };
}

function renderHero() {
  const nw = DATA.netWorth;
  const h = new Date().getHours();
  $('hero-kicker').textContent = `${h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'}. Your net worth`;
  if (!nw) { $('hero-number').textContent = '–'; return; }
  const c = compactInr(nw.total);
  $('hero-number').innerHTML = `<span class="cur">₹</span>${esc(c.num)}<span class="unit">${esc(c.unit)}</span>`;
  const m = nw.changes.find((x) => x.label === '1 month' && x.available);
  const y = nw.changes.find((x) => x.label === '1 year' && x.available);
  const chips = [
    m && `<span class="hero-chip">${arrow(m.abs)} ${pct(m.pct)} <em>this month</em></span>`,
    y && `<span class="hero-chip">${arrow(y.abs)} ${pct(y.pct)} <em>this year</em></span>`,
    `<span class="hero-chip">${nw.allTimeHigh.fromHighPct > -0.005 ? 'At its all-time high' : `${pct(nw.allTimeHigh.fromHighPct)} <em>from the high</em>`}</span>`,
    DATA.market?.totals?.navDate && `<span class="hero-chip"><em>Live NAVs</em> ${esc(DATA.market.totals.navDate)}</span>`,
  ].filter(Boolean);
  $('hero-chips').innerHTML = chips.join('');
  $('hero-asof').textContent = `As of ${nw.asOf}`;
}

function renderTicker() {
  const msgs = DATA.messages || [];
  if (!msgs.length && !STOCKS?.stocks?.length) { $('ticker').hidden = true; return; }
  $('ticker').hidden = false;
  const heads = (typeof STOCKS !== 'undefined' && STOCKS?.stocks ? STOCKS.stocks : []).filter((s) => s.news.length).map((s) => ({ area: s.ticker, text: s.news[0].title }));
  const items = [...heads, ...msgs].map((m) => `<span class="tk-item"><b>${esc(m.area)}</b> ${esc(m.text)}</span>`).join('');
  // Two copies so the loop is seamless; speed scales with length.
  $('ticker-track').innerHTML = items + items;
  $('ticker-track').style.animationDuration = `${Math.max(40, (msgs.length + 6) * 9)}s`;
}

// ---------- market check (live data, not in the sheet) ----------

function renderMarket() {
  const mk = DATA.market;
  if (!mk || !mk.funds.length) {
    $('mf-perf-sub').textContent = 'Live market data is unavailable right now. Try Refresh in a minute.';
    $('mf-costs-sub').textContent = 'Fund details need live market data, which is unavailable right now.';
    ['mk-vs', 'mk-ret', 'mk-table', 'mf-cost-tiles', 'mf-facts'].forEach((id) => ($(id).innerHTML = ''));
    return;
  }
  const t = mk.totals;
  $('mf-perf-sub').textContent = `Live NAVs of ${t.navDate} from AMFI (via mfapi.in). Each fund is compared with an index fund for its category. ${t.beatingIndex3y} of ${t.withIndex3y} funds beat their index over 3 years; choosing these funds over index funds ${t.selectionEdge >= 0 ? 'earned' : 'cost'} about ${inr(Math.abs(t.selectionEdge), true)}.${t.partial ? ` Only ${t.matched} of ${t.held} funds loaded this time; press Refresh to try the rest.` : ''}`;

  // Costs and facts
  const withTer = mk.funds.filter((r) => r.ter != null);
  $('mf-cost-tiles').innerHTML = withTer.length ? [
    tile('You pay in fund fees', `${inr(t.annualCost, true)} a year`, `${pctPlain(t.weightedTer, 2)} weighted expense ratio`, 'muted'),
    tile('Cheapest', esc(withTer.reduce((a, b) => (b.ter < a.ter ? b : a)).short), pctPlain(withTer.reduce((a, b) => (b.ter < a.ter ? b : a)).ter, 2), 'muted'),
    tile('Costliest', esc(withTer.reduce((a, b) => (b.ter > a.ter ? b : a)).short), pctPlain(withTer.reduce((a, b) => (b.ter > a.ter ? b : a)).ter, 2), 'muted'),
  ].join('') : '';
  const yrs = (d) => (d ? ((Date.now() - Date.parse(d)) / (365.25 * 864e5)).toFixed(0) : '–');
  $('mf-facts').innerHTML = table(
    ['Fund', 'Expense ratio', 'Fees / year', 'Fund size', 'Risk', 'Benchmark', 'Lead manager', 'Fund age'],
    [...mk.funds].sort((a, b) => (b.annualCost || 0) - (a.annualCost || 0)).map((r) => {
      const lead = (r.managers || []).slice().sort((a, b) => (a.since || '').localeCompare(b.since || ''))[0];
      return [
        `<span title="${esc(r.schemeName)}">${esc(r.short)}</span>`,
        r.ter == null ? '–' : pctPlain(r.ter, 2),
        r.annualCost == null ? '–' : inr(r.annualCost),
        r.aumCr == null ? '–' : `₹${Math.round(r.aumCr).toLocaleString('en-IN')} Cr`,
        esc(r.riskometer || '–'),
        `<span class="muted clip" title="${esc(r.officialBenchmark || r.benchmark || '')}">${esc(r.officialBenchmark || r.benchmark || '–')}</span>`,
        lead ? `${esc(lead.name)} <span class="muted">since ${esc((lead.since || '').slice(0, 4))}</span>${r.managers.length > 1 ? ` <span class="muted">+${r.managers.length - 1}</span>` : ''}` : '–',
        `${yrs(r.launched)} yrs`,
      ];
    }),
  );

  const vs = mk.funds.filter((r) => r.vsIndex3y !== null).sort((a, b) => b.vsIndex3y - a.vsIndex3y);
  hBars($('mk-vs'), vs.map((r) => ({
    label: r.short,
    value: r.vsIndex3y,
    tip: `<div class="t-title">${esc(r.short)} vs ${esc(r.benchmark)}</div><div class="t-value">${esc(pct(r.vsIndex3y))} a year</div><div>Fund ${esc(pctPlain(r.r3y))} · index ${esc(pctPlain(r.bench3y))} (3Y)</div>`,
  })), { format: (v) => pct(v), diverging: true, labelWidth: 170 });

  const edge = mk.funds.filter((r) => r.selectionEdge !== null).sort((a, b) => b.selectionEdge - a.selectionEdge);
  hBars($('mk-ret'), edge.map((r) => ({
    label: r.short,
    value: r.selectionEdge,
    tip: `<div class="t-title">${esc(r.short)} since ${esc(r.sinceDate)}</div><div class="t-value">${esc(r.selectionEdge >= 0 ? '+' : '−')}${esc(inr(Math.abs(r.selectionEdge)))}</div><div>Fund ${esc(pctPlain(r.sinceCagr))} a year · ${esc(r.benchmark)} ${esc(pctPlain(r.benchSinceCagr))}</div>`,
  })), { format: (v) => `${v >= 0 ? '+' : '−'}${inr(Math.abs(v), true)}`, diverging: true, labelWidth: 170 });

  $('mk-table').innerHTML = table(
    ['Fund', 'Category', 'Live NAV', '1Y', '3Y', '5Y', 'Index', 'Index 3Y', 'vs index', 'Worst fall (3Y)', 'Off 1Y high', 'Live value'],
    mk.funds.map((r) => [
      `<span title="${esc(r.schemeName)} (AMFI ${r.schemeCode})">${esc(r.short)}</span>`,
      esc(r.category),
      `${r.liveNav.toFixed(2)} <span class="muted">${esc(r.navDate.slice(5))}</span>`,
      `<span class="${cls(r.r1y)}">${pct(r.r1y)}</span>`,
      r.r3y === null ? '–' : pctPlain(r.r3y),
      r.r5y === null ? '–' : pctPlain(r.r5y),
      esc(r.benchmark || '–'),
      r.bench3y === null ? '–' : pctPlain(r.bench3y),
      r.vsIndex3y === null ? '–' : `<span class="${cls(r.vsIndex3y)}">${pct(r.vsIndex3y)}</span>`,
      r.maxDrawdown === null ? '–' : `<span class="down">${pct(r.maxDrawdown, 0)}</span>`,
      r.fromHigh === null ? '–' : pct(r.fromHigh, 0),
      inr(r.liveValue),
    ]),
  );
}

// ---------- what the funds own (browser-side, from monthly portfolio disclosures) ----------

let HOLD = null;
async function loadFundHoldings(force = false) {
  try {
    HOLD = await loadHoldings({ force });
  } catch (err) {
    HOLD = { error: err.message };
  }
  renderHoldings();
}

function renderHoldings() {
  const sub = $('hold-sub');
  if (!HOLD) { sub.textContent = 'Loading the funds\' latest monthly portfolios…'; return; }
  const ids = ['hold-tiles', 'hold-overlap', 'hold-pairs', 'hold-look', 'hold-funds'];
  if (HOLD.error || !DATA) {
    sub.textContent = HOLD.error ? `Fund holdings unavailable right now (${HOLD.error}).` : '';
    ids.forEach((id) => ($(id).innerHTML = ''));
    return;
  }
  const mine = (DATA.market?.funds?.length ? DATA.market.funds.map((r) => ({ short: r.short, fund: r.fund, value: r.liveValue }))
    : (DATA.mutualFunds?.funds || []).map((f) => ({ short: f.short, fund: f.fund, value: f.value })));
  const direct = [
    ...(DATA.equity?.holdings || []).map((h) => ({ symbol: h.ticker, name: h.name, value: h.current, kind: 'stock' })),
    ...(DATA.rsu?.holdings || []).map((h) => ({ symbol: h.ticker, name: h.name, value: h.value, kind: 'RSU' })),
  ];
  const a = analyseHoldings(HOLD, mine, direct);
  const total = mine.reduce((x, m) => x + m.value, 0);
  const monthLbl = a.month ? new Date(a.month + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
  sub.textContent = `Portfolios as of ${monthLbl}, from the funds' monthly disclosures (compiled by TigZig, which covers 24 large equity funds). Covers ${a.covered.length} of your ${mine.length} funds (${pctPlain(total ? a.coveredValue / total : 0, 0)} of your mutual-fund money)${a.missing.length ? `; not covered: ${a.missing.map((m) => m.short).join(', ')}` : ''}. Overlap = the share of holdings two funds have in common.`;
  if (!a.covered.length) { ids.forEach((id) => ($(id).innerHTML = '')); return; }

  const top = a.pairs[0];
  const viaMf = a.lookThrough.reduce((x, s) => x + s.viaMf, 0);
  const top10 = a.lookThrough.filter((s) => s.viaMf > 0).sort((x, y) => y.viaMf - x.viaMf).slice(0, 10).reduce((x, s) => x + s.viaMf, 0);
  const multi = a.lookThrough.filter((s) => s.funds.length >= 3).length;
  $('hold-tiles').innerHTML = [
    tile('Companies you own through funds', a.uniqueStocks.toLocaleString('en-IN'), `across ${a.covered.length} funds`, 'muted'),
    tile('Biggest overlap', top ? `${pctPlain(top.overlap, 0)}` : '–', top ? `${top.a} & ${top.b}` : '', top && top.overlap > 0.3 ? 'down' : 'muted'),
    tile('Held by 3+ of your funds', `${multi} companies`, 'the same bets several times', 'muted'),
    tile('Top 10 companies', viaMf ? pctPlain(top10 / viaMf, 0) : '–', 'of the stock money in these funds', 'muted'),
  ].join('');

  // Overlap heatmap: one sequential hue, stronger = more in common.
  const head = `<tr><th></th>${a.covered.map((f) => `<th title="${esc(f.short)}">${esc(f.short.split(' ').slice(0, 2).join(' '))}</th>`).join('')}</tr>`;
  const body = a.covered.map((f, i) => `<tr><th style="text-align:left">${esc(f.short)}</th>${a.covered.map((g, j) => {
    if (i === j) return '<td class="cell self">–</td>';
    const v = a.overlap[i][j];
    return `<td class="cell" style="background:color-mix(in srgb, var(--s1) ${Math.round(Math.min(1, v / 0.5) * 70)}%, transparent)" title="${esc(f.short)} & ${esc(g.short)}: ${pctPlain(v, 1)} in common">${pctPlain(v, 0)}</td>`;
  }).join('')}</tr>`).join('');
  $('hold-overlap').innerHTML = `<table class="heat"><thead>${head}</thead><tbody>${body}</tbody></table>`;

  $('hold-pairs').innerHTML = `<ul class="pairs">${a.pairs.slice(0, 6).map((p) => `<li><span>${esc(p.a)} &amp; ${esc(p.b)}</span><span><b>${pctPlain(p.overlap, 0)}</b> <span class="muted">· ${p.shared} stocks</span></span><span class="bar"><span style="width:${Math.round(Math.min(1, p.overlap) * 100)}%"></span></span></li>`).join('')}</ul>
    ${top && top.overlap > 0.3 ? `<p class="sub" style="margin-top:12px">${esc(top.a)} and ${esc(top.b)} share ${pctPlain(top.overlap, 0)} of their holdings, so together they diversify less than two funds would suggest.</p>` : ''}`;

  $('hold-look').innerHTML = table(
    ['Company', 'Through your funds', 'Directly', 'Total', 'Held by'],
    a.lookThrough.slice(0, 25).map((s) => [
      `${esc(s.name)}${s.symbol ? ` <span class="muted">${esc(s.symbol)}</span>` : ''}`,
      s.viaMf ? inr(s.viaMf) : '–',
      s.direct ? `${inr(s.direct)}${s.kind === 'RSU' ? ' <span class="muted">RSU</span>' : ''}` : '–',
      `<b>${inr(s.total)}</b>`,
      s.funds.length ? `<span title="${esc(s.funds.map((f) => `${f.short} ${pctPlain(f.pct, 1)}`).join(', '))}">${s.funds.length} fund${s.funds.length === 1 ? '' : 's'}</span>` : '<span class="muted">direct only</span>',
    ]),
  );

  $('hold-funds').innerHTML = a.covered.map((f) => `<div>
      <h4>${esc(f.short)} <span class="muted" style="font-weight:400">· ${f.stocks} stocks · top 10 = ${pctPlain(f.top10Pct, 0)}${f.equityPct < 0.95 ? ` · ${pctPlain(1 - f.equityPct, 0)} cash/other` : ''}</span></h4>
      <ol>${f.top.map((x) => `<li>${esc(x.name)} <span>${pctPlain(x.pct, 1)}</span></li>`).join('')}</ol>
    </div>`).join('');
}

// ---------- financial independence planner (all in today's rupees) ----------

const FI_KEY = 'fiPlanner';
function fiDefaults() {
  const out = { corpus: Math.round(DATA.netWorth?.total || 0), expense: 0, invest: 0, ret: 10, infl: 6, swr: 3.5 };
  const d = DATA.spending?.INR;
  if (d) {
    const ex = getExcluded('INR');
    const sumEx = (obj) => Object.entries(obj).reduce((a, [c, v]) => a + (ex.has(c) ? 0 : v), 0);
    const months = d.months.filter((m) => !m.partial).slice(-12);
    if (months.length) {
      const spend = months.reduce((a, m) => a + sumEx(m.categories), 0) / months.length;
      const income = months.reduce((a, m) => a + sumEx(m.creditByCategory), 0) / months.length;
      out.expense = Math.round(spend / 1000) * 1000;
      out.invest = Math.max(0, Math.round((income - spend) / 1000) * 1000);
      out.basis = `average of your last ${months.length} complete months in BankDataINR`;
    }
  }
  return out;
}

function fiSimulate({ corpus, expense, invest, ret, infl, swr }, maxYears = 50) {
  const target = (expense * 12) / (swr / 100);
  const real = (1 + ret / 100) / (1 + infl / 100) - 1;
  const rm = Math.pow(1 + real, 1 / 12) - 1;
  const path = [];
  let c = corpus;
  let fiMonth = c >= target ? 0 : null;
  for (let k = 0; k <= maxYears * 12; k++) {
    if (k) c = c * (1 + rm) + invest;
    if (fiMonth === null && c >= target) fiMonth = k;
    path.push({ k, value: c });
    if (fiMonth !== null && k >= fiMonth + 60 && k >= 120) break;
  }
  return { target, fiMonth, path, real };
}

function monthsLabel(m) {
  if (m === null) return 'Not within 50 years';
  if (m === 0) return 'Already there';
  const y = Math.floor(m / 12);
  const mo = m % 12;
  return `${y ? `${y} yr${y > 1 ? 's' : ''}` : ''}${y && mo ? ' ' : ''}${mo ? `${mo} mo` : ''}`;
}
const addMonths = (k) => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + k); return d.toISOString().slice(0, 10); };

function renderFI() {
  const defs = fiDefaults();
  const saved = JSON.parse(localStorage.getItem(FI_KEY) || '{}');
  const v = { ...defs, ...saved };
  const fields = [
    ['corpus', 'Invested today (₹)', 'Defaults to your net worth', 10000],
    ['expense', 'Monthly expenses (₹)', defs.basis ? `Default: ${defs.basis}. Indian accounts only, so add your Malaysia living costs (in ₹).` : 'Your monthly living costs', 1000],
    ['invest', 'Monthly investing (₹)', 'Default: average income minus spend', 1000],
    ['ret', 'Expected return (% a year)', 'Before inflation', 0.5],
    ['infl', 'Inflation (% a year)', 'India CPI has averaged about 5–6%', 0.5],
    ['swr', 'Safe withdrawal rate (%)', '3–4% is common; lower is safer', 0.25],
  ];
  $('fi-form').innerHTML = fields.map(([k, label, hint, step]) => `
    <label class="fi-field"><span>${esc(label)}</span>
      <input type="number" inputmode="decimal" step="${step}" min="0" data-k="${k}" value="${v[k]}" />
      <small>${esc(hint)}</small></label>`).join('') +
    `<div class="fi-actions"><button id="fi-reset" type="button">Reset to my data</button></div>`;
  $('fi-form').querySelectorAll('input').forEach((inp) => (inp.oninput = () => {
    const cur = JSON.parse(localStorage.getItem(FI_KEY) || '{}');
    const n = Number(inp.value);
    if (Number.isFinite(n)) { cur[inp.dataset.k] = n; localStorage.setItem(FI_KEY, JSON.stringify(cur)); drawFI({ ...defs, ...cur }); }
  }));
  $('fi-reset').onclick = () => { localStorage.removeItem(FI_KEY); renderFI(); };
  drawFI(v);
}

function drawFI(v) {
  if (!(v.swr > 0) || !(v.expense > 0)) { $('fi-tiles').innerHTML = '<div class="empty">Enter monthly expenses and a withdrawal rate.</div>'; $('fi-chart').innerHTML = ''; return; }
  const sim = fiSimulate(v);
  const coast = fiSimulate({ ...v, invest: 0 });
  const plus = fiSimulate({ ...v, invest: v.invest + 10000 });
  const progress = v.corpus / sim.target;
  const runway = v.corpus / (v.expense * 12);
  const saved = sim.fiMonth !== null && plus.fiMonth !== null ? sim.fiMonth - plus.fiMonth : null;
  $('fi-tiles').innerHTML = [
    tile('FI number', inr(sim.target, true), `${inr(v.expense * 12, true)} a year ÷ ${v.swr}%`, 'muted'),
    tile('Progress', pctPlain(Math.min(progress, 9.99), 0), progress >= 1 ? 'you have reached it' : `${inr(sim.target - v.corpus, true)} to go`, progress >= 1 ? 'up' : 'muted'),
    tile('Time to FI', monthsLabel(sim.fiMonth), sim.fiMonth ? `around ${new Date(addMonths(sim.fiMonth)).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })}` : '', 'muted'),
    tile('If you stop investing', monthsLabel(coast.fiMonth), 'growth alone (coast FI)', 'muted'),
    tile('Runway today', `${runway.toFixed(1)} years`, 'of expenses, with no growth', 'muted'),
    tile('+₹10k a month', saved === null ? '–' : saved > 0 ? `${monthsLabel(saved)} sooner` : 'no change', 'extra investing', 'muted'),
  ].join('');
  $('fi-note').textContent = `Real return ${pctPlain(sim.real)} a year (${v.ret}% minus ${v.infl}% inflation). Figures are in today's rupees. This is a simple projection, not financial advice.`;
  const pts = sim.path.filter((p, i) => i % 3 === 0 || i === sim.path.length - 1).map((p) => ({ date: addMonths(p.k), value: p.value }));
  lineChart($('fi-chart'), pts, { format: inr, label: 'Projected corpus', refLine: { value: sim.target, label: `FI ${inr(sim.target, true)}` } });
}

function renderLiveFx() {
  const r = DATA.retirement;
  const fx = DATA.market?.fx;
  if (!r || !fx) return;
  const live = r.totalINR * (fx.rate / r.fx);
  $('ret-tiles').insertAdjacentHTML('beforeend', tile(`At today's rate (₹${fx.rate.toFixed(2)})`, inr(live, true), `${live >= r.totalINR ? '+' : '−'}${inr(Math.abs(live - r.totalINR), true)} vs sheet rate · ECB ${fx.date}`, cls(live - r.totalINR)));
}

// ---------- stock research: news + last 4 quarters (loaded after the main data) ----------

let STOCKS = null;
const VIEW_LEVEL = { positive: 'positive', info: 'info', warning: 'warning', critical: 'critical', stale: 'unknown', none: 'unknown' };

function bigMoney(v, cur) {
  if (v === null || v === undefined) return '–';
  if (cur === 'USD') return Math.abs(v) >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : '$' + (v / 1e6).toFixed(0) + 'M';
  return `₹${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
}
function ago(iso) {
  if (!iso) return '';
  const h = (Date.now() - Date.parse(iso)) / 3600000;
  if (h < 1) return 'just now';
  if (h < 24) return `${Math.round(h)}h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
const qLabel = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

function renderStocks() {
  const box = $('st-list');
  if (!STOCKS) { box.innerHTML = '<div class="empty">Loading news and results…</div>'; return; }
  if (STOCKS.error) { box.innerHTML = `<div class="empty">Could not load stock research: ${esc(STOCKS.error)}</div>`; return; }
  if (!STOCKS.stocks.length) { box.innerHTML = `<div class="empty">${esc((STOCKS.warnings || [])[0] || 'No stocks found.')}</div>`; return; }
  const held = new Map((DATA?.equity?.holdings || []).map((h) => [h.ticker, h]));
  $('st-sub').textContent = `Headlines from the last 14 days (Bing News, Yahoo Finance) and the last four reported quarters (Yahoo Finance). The view is a rule-based reading of the reported numbers, not a recommendation. Updated ${new Date(STOCKS.generatedAt).toLocaleString()}.`;
  const order = [...STOCKS.stocks].sort((a, b) => (held.get(b.ticker)?.current || 0) - (held.get(a.ticker)?.current || 0));
  box.innerHTML = order.map((s) => {
    const h = held.get(s.ticker);
    const r = s.results;
    const qs = r.quarters || [];
    const maxRev = Math.max(...qs.map((q) => q.revenue || 0), 1);
    const resultRows = qs.map((q) => `<tr>
        <td>${esc(qLabel(q.date))}</td>
        <td><span class="qbar" style="width:${Math.round(((q.revenue || 0) / maxRev) * 100)}%"></span>${esc(bigMoney(q.revenue, s.currency))}</td>
        <td class="${q.net < 0 ? 'down' : ''}">${esc(bigMoney(q.net, s.currency))}</td>
        <td>${q.revenue ? `${((q.net / q.revenue) * 100).toFixed(1)}%` : '–'}</td></tr>`).join('');
    const news = s.news.map((n) => `<li>
        <span class="dot ${n.tone === 'up' ? 'positive' : n.tone === 'down' ? 'warning' : 'unknown'}" title="${n.tone === 'up' ? 'Positive keywords' : n.tone === 'down' ? 'Negative keywords' : 'Neutral'}"></span>
        <span>${n.link ? `<a href="${esc(n.link)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a>` : esc(n.title)}
        <small class="muted">${esc(n.source || '')}${n.date ? ` · ${esc(ago(n.date))}` : ''}</small></span></li>`);
    return `<article class="stock-card">
      <div class="sc-head">
        <div>
          <div class="sc-name">${esc(s.company)}</div>
          <div class="chips"><span class="chip">${esc(s.ticker)} · ${esc(s.exchange)}</span>${s.sector ? `<span class="chip">${esc(s.sector)}</span>` : ''}${h ? `<span class="chip">${pctPlain(h.weight, 0)} of equity</span><span class="chip ${cls(h.pnl)}">${pct(h.pnlPct, 0)} on cost</span>` : ''}${DATA?.rsu?.holdings.find((x) => x.ticker === s.ticker) ? `<span class="chip">RSU · ${DATA.rsu.holdings.find((x) => x.ticker === s.ticker).shares} shares</span>` : ''}</div>
        </div>
        <span class="badge ${VIEW_LEVEL[r.status] || 'unknown'}"><span class="dot"></span>${esc(r.label)}</span>
      </div>
      <div class="sc-body">
        <div>
          <h4>Last ${qs.length || 4} quarters${r.latest ? ` <span class="muted">to ${esc(qLabel(r.latest))}</span>` : ''}</h4>
          ${qs.length ? `<table class="qtable"><thead><tr><th>Quarter</th><th>Revenue</th><th>Net profit</th><th>Margin</th></tr></thead><tbody>${resultRows}</tbody></table>` : ''}
          <ul class="reasons">${(r.reasons || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
        <div>
          <h4>Latest news</h4>
          ${news.length ? `<ul class="news">${news.slice(0, 5).join('')}</ul>${news.length > 5 ? `<details><summary>${news.length - 5} more</summary><ul class="news">${news.slice(5).join('')}</ul></details>` : ''}` : s.newsOk === false ? '<div class="empty">News unavailable right now. Try Refresh later.</div>' : '<div class="empty">No headlines naming this company in the last 14 days.</div>'}
        </div>
      </div>
    </article>`;
  }).join('');
  renderTicker();
}

async function loadStocks(refresh = false) {
  STOCKS = null;
  renderStocks();
  try {
    const res = await fetch(`/api/stocks${refresh ? '?refresh=1' : ''}`, { credentials: 'same-origin' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || body.error || `HTTP ${res.status}`);
    STOCKS = body;
  } catch (err) {
    STOCKS = { error: err.message };
  }
  renderStocks();
}

// ---------- transactions from the CAS statement ----------

let casFund = '';
function renderCas() {
  const c = DATA.cas;
  const sec = $('cas');
  if (!c) {
    $('cas-sub').innerHTML = 'Upload the <b>CAS detailed report (.xlsx)</b> from MFCentral, CAMS or KFintech to see your exact returns. It is read in your browser; only fund names, dates, units, NAVs and amounts are sent (not your name, PAN, contact details or folio numbers). Download it from your first investment for full history.';
    $('cas-remove').hidden = true;
    ['cas-tiles', 'cas-xirr', 'cas-months', 'cas-funds', 'cas-tx'].forEach((id) => ($(id).innerHTML = ''));
    sec.querySelectorAll('.grid2, details').forEach((e) => (e.style.display = 'none'));
    return;
  }
  sec.querySelectorAll('.grid2, details').forEach((e) => (e.style.display = ''));
  $('cas-remove').hidden = c.source !== 'upload';
  if (!$('cas-status').dataset.busy) $('cas-status').textContent = c.source === 'upload' ? `Uploaded ${new Date(c.uploadedAt).toLocaleDateString()}` : 'From the sheet tabs';
  const t = c.totals;
  const hurdle = DATA.mutualFunds?.hurdle ?? 0.07;
  $('cas-sub').textContent = `${c.funds.length} funds and ${c.count} transactions from ${c.fromDate} to ${c.toDate}. XIRR is the annual return on your actual dates and amounts. Units you held before ${c.fromDate} count as invested that day at its NAV. Valued at live NAVs.`;
  const sign = (v) => (v >= 0 ? '+' : '−');
  $('cas-tiles').innerHTML = [
    tile('Your return (XIRR)', t.xirr === null ? '–' : `<span class="${t.xirr < hurdle ? 'down' : 'up'}">${pctPlain(t.xirr)}</span>`, `FD ${pctPlain(hurdle, 0)} · ${t.complete ? 'all funds' : 'funds with full history'}`, 'muted'),
    tile('vs an FD, same dates', t.vsFd === null ? '–' : `<span class="${cls(t.vsFd)}">${sign(t.vsFd)}${inr(Math.abs(t.vsFd), true)}</span>`, 'value now + withdrawals vs FD', 'muted'),
    tile('Invested in period', inr(t.buys, true), `since ${c.fromDate}${t.opening ? ` · plus ${inr(t.opening, true)} held before` : ''}`, 'muted'),
    tile('Redeemed', inr(t.sells, true), `${t.closedCount} fund${t.closedCount === 1 ? '' : 's'} fully sold`, 'muted'),
  ].join('');

  const withX = c.funds.filter((f) => f.xirr !== null).sort((a, b) => b.xirr - a.xirr);
  hBars($('cas-xirr'), withX.map((f) => ({
    label: f.short + (f.open ? '' : ' (sold)'),
    value: f.xirr,
    tip: `<div class="t-title">${esc(f.short)}</div><div class="t-value">${esc(pct(f.xirr))} a year</div><div>${f.vsFd === null ? '' : `${esc(sign(f.vsFd))}${esc(inr(Math.abs(f.vsFd)))} vs FD`}${f.opening ? ` · from ${esc(f.opening.date)}` : ''}</div>`,
  })), { format: (v) => pct(v), diverging: true, labelWidth: 190, refLine: { value: hurdle, label: `FD ${pctPlain(hurdle, 0)}` } });

  const ml = (k) => new Date(k + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
  columns($('cas-months'), c.months.map((m) => ({
    label: ml(m.month),
    value: Math.max(0, m.buy),
    tip: `<div class="t-title">${esc(ml(m.month))}</div><div class="t-value">${esc(inr(m.buy))} in</div>${m.sell ? `<div>${esc(inr(m.sell))} redeemed</div>` : ''}`,
  })), { format: (v, compact) => inr(v, compact) });

  $('cas-funds').innerHTML = table(
    ['Fund', 'Status', 'XIRR', 'vs FD', 'Value now', 'Bought', 'Redeemed', 'Held before', 'Transactions', 'Last'],
    c.funds.map((f) => [
      esc(f.short),
      f.open ? 'Held' : '<span class="muted">Sold</span>',
      f.xirr === null ? '<span class="muted" title="Units bought before the statement start have no known NAV">–</span>' : `<span class="${f.xirr < hurdle ? 'down' : 'up'}">${pctPlain(f.xirr)}</span>`,
      f.vsFd === null ? '–' : `<span class="${cls(f.vsFd)}">${sign(f.vsFd)}${inr(Math.abs(f.vsFd))}</span>`,
      f.open ? inr(f.value) : '–',
      inr(f.buys),
      f.sells ? inr(f.sells) : '–',
      f.opening ? `${f.opening.units.toFixed(1)} u @ ${f.opening.nav.toFixed(2)}` : '–',
      String(f.count),
      esc(f.last || '–'),
    ]),
  );

  const names = [...new Set(c.recent.map((r) => r.fund))].sort();
  if (casFund && !names.includes(casFund)) casFund = '';
  $('cas-filter').innerHTML = `<option value="">All funds</option>${names.map((n) => `<option ${n === casFund ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
  $('cas-filter').onchange = (e) => { casFund = e.target.value; renderCas(); };
  $('cas-filter').onclick = (e) => e.stopPropagation();
  const KIND = { buy: 'Buy', sell: 'Sell', reversal: 'Bounced' };
  $('cas-tx').innerHTML = table(
    ['Date', 'Fund', 'Type', 'Amount', 'Units', 'NAV', 'Detail'],
    c.recent.filter((r) => !casFund || r.fund === casFund).map((r) => [
      esc(r.date),
      esc(r.fund),
      KIND[r.kind] || esc(r.kind),
      `<span class="${r.kind === 'buy' ? '' : 'down'}">${r.amount < 0 ? '−' : ''}${inr(Math.abs(r.amount))}</span>`,
      r.units.toFixed(3),
      r.nav === null ? '–' : r.nav.toFixed(2),
      `<span class="muted">${esc(r.desc)}</span>`,
    ]),
  );
}

// Upload: the file is read here, trimmed to the tables, and only those rows are sent.
function casBusy(msg) {
  const st = $('cas-status');
  st.textContent = msg;
  st.dataset.busy = msg ? '1' : '';
  document.querySelector('label[for="cas-file"]').setAttribute('aria-disabled', msg ? 'true' : 'false');
}
$('cas-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    if (!/\.xlsx$/i.test(file.name)) throw new Error('Choose the .xlsx file (the PDF CAS is not supported).');
    if (file.size > 5e6) throw new Error('That file is larger than a CAS report should be.');
    casBusy('Reading…');
    const payload = casPayload(await readXlsx(await file.arrayBuffer()));
    casBusy('Uploading…');
    const res = await fetch('/api/cas', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    casBusy('');
    await load(true);
    $('cas-status').textContent = `Uploaded: ${body.transactions} transactions, ${body.funds} funds (${body.fromDate} to ${body.toDate}).`;
  } catch (err) {
    casBusy('');
    $('cas-status').textContent = `Upload failed: ${err.message}`;
  }
});
$('cas-remove').addEventListener('click', async () => {
  if (!confirm('Remove the uploaded CAS statement from the dashboard?')) return;
  casBusy('Removing…');
  try {
    const res = await fetch('/api/cas', { method: 'DELETE', credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    casBusy('');
    await load(true);
  } catch (err) {
    casBusy('');
    $('cas-status').textContent = `Could not remove: ${err.message}`;
  }
});

// ---------- load ----------

function renderAll() {
  // Two notices shown; the rest fold away so a bad data day doesn't bury the page.
  const ws = (DATA.warnings || []).map((w) => `<div class="banner">${esc(w)}</div>`);
  const banners = ws.length > 2 ? `${ws.slice(0, 2).join('')}<details class="banner-more"><summary>${ws.length - 2} more notice${ws.length - 2 === 1 ? '' : 's'}</summary><div>${ws.slice(2).join('')}</div></details>` : ws.join('');
  $('banners').innerHTML = banners;
  $('banners').style.display = banners ? 'grid' : 'none';
  $('banners').style.gap = '8px';
  renderHero();
  renderTicker();
  renderMessages();
  renderNetWorth();
  renderAllocation();
  renderEquity();
  renderStocks();
  renderMF();
  renderMarket();
  renderHoldings();
  renderRsu();
  renderCas();
  renderRetirement();
  renderLiveFx();
  renderSpending();
  renderFI();
  const t = new Date(DATA.generatedAt);
  $('meta').textContent = `Updated ${t.toLocaleString()}${DATA.cached ? ' (cached)' : ''}`;
}

async function load(refresh = false) {
  $('meta').textContent = 'Loading…';
  try {
    const res = await fetch(`/api/insights${refresh ? '?refresh=1' : ''}`, { credentials: 'same-origin' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(res.status === 401 ? `Not authorised (${body.detail || 'sign in through Cloudflare Access'})` : body.detail || `HTTP ${res.status}`);
    DATA = body;
    renderAll();
    loadStocks(refresh);
    if (!HOLD || refresh) loadFundHoldings();
  } catch (err) {
    $('meta').textContent = 'Error';
    $('banners').innerHTML = `<div class="banner error">Could not load data: ${esc(err.message)}</div>`;
  }
}

$('refresh').onclick = () => load(true);
$('theme').onclick = () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  localStorage.setItem('theme', root.dataset.theme);
};
const savedTheme = localStorage.getItem('theme');
if (savedTheme) document.documentElement.dataset.theme = savedTheme;

// On tall, narrow screens anchor the hero art to the right so the climber stays in view.
function fitHero() {
  const hero = $('hero');
  const mode = hero.offsetWidth / hero.offsetHeight < 1.1 ? 'xMaxYMax slice' : 'xMidYMax slice';
  hero.querySelectorAll('svg.hero-back, svg.hero-front').forEach((s) => s.setAttribute('preserveAspectRatio', mode));
}
fitHero();

let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { fitHero(); if (DATA) renderAll(); }, 150);
});


// Header turns solid once the hero scrolls away; the sky layer drifts slower than the page.
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let scrollTick = false;
function onScroll() {
  if (scrollTick) return;
  scrollTick = true;
  requestAnimationFrame(() => {
    const y = scrollY;
    const heroH = $('hero').offsetHeight;
    const mast = $('top');
    mast.classList.toggle('solid', y > heroH - mast.offsetHeight - 10);
    document.documentElement.style.setProperty('--mast-h', `${mast.offsetHeight + 16}px`);
    if (!reduceMotion && y < heroH) document.querySelector('.hero-back').style.transform = `translateY(${(y * 0.25).toFixed(1)}px)`;
    scrollTick = false;
  });
}
addEventListener('scroll', onScroll, { passive: true });
onScroll();

load();
