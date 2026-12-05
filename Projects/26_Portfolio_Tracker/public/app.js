import { lineChart, hBars, segBar, columns, esc } from './charts.js';

const $ = (id) => document.getElementById(id);
let DATA = null;
const state = { range: '1Y', currency: 'INR', month: null, txCategory: '', txSearch: '' };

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
  const items = foldOther(nw.allocation).map((a, i) => {
    const slot = a.name === 'Other' ? null : SLOTS[i];
    return { ...a, label: a.name, color: slot ? `var(${slot})` : 'var(--other)', ink: slot && INK[slot] };
  });
  segBar($('alloc-chart'), items, { format: inr });
  $('alloc-legend').innerHTML = items
    .map((a) => `<span class="item"><span class="sw" style="background:${a.color}"></span>${esc(a.name)} <span class="val">${pctPlain(a.share)} · ${inr(a.value, true)}</span></span>`)
    .join('');
  const rows = nw.allocation.map((a) => [esc(a.name), inr(a.value), pctPlain(a.share), a.change30d === null ? '–' : `<span class="${cls(a.change30d)}">${a.change30d >= 0 ? '+' : '−'}${inr(Math.abs(a.change30d))}</span>`]);
  for (const l of nw.liabilities) rows.push([`${esc(l.name)} (liability)`, `<span class="down">${inr(l.value)}</span>`, '', '']);
  $('alloc-table').innerHTML = table(['Asset class', 'Value', 'Share', '30-day change'], rows);
}

function renderEquity() {
  const eq = DATA.equity;
  if (!eq) { $('eq-tiles').innerHTML = '<div class="empty">No equity data</div>'; return; }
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
    tip: `<div class="t-title">${esc(h.name)} (${esc(h.ticker)})</div><div class="t-value">${esc(inr(h.pnl))} · ${esc(pct(h.pnlPct))}</div><div>Avg ${esc(h.avg.toFixed(2))} → LTP ${esc(h.ltp.toFixed(2))}</div>`,
  })), { format: inr, diverging: true });
  const capItems = eq.capSplit.map((c, i) => ({ label: c.name, value: c.value, color: `var(${SLOTS[i] || '--other'})`, ink: INK[SLOTS[i]] }));
  segBar($('eq-cap'), capItems, { format: inr });
  $('eq-cap-legend').innerHTML = capItems.map((c, i) => `<span class="item"><span class="sw" style="background:${c.color}"></span>${esc(c.label)} <span class="val">${pctPlain(eq.capSplit[i].share)}</span></span>`).join('');
  $('eq-table').innerHTML = table(
    ['Stock', 'Qty', 'Avg', 'LTP', 'Invested', 'Current', 'P/L', 'P/L %', 'Weight', 'Cap'],
    eq.holdings.map((h) => [
      `${esc(h.name)} <span class="muted">${esc(h.ticker)}</span>`,
      h.qty.toLocaleString('en-IN'),
      h.avg.toFixed(2),
      h.ltp.toFixed(2),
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
      ['Annualised (CAGR)', f.cagr === null ? '–' : pctPlain(f.cagr)],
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
    ['Fund', 'Category', 'Verdict', 'Invested', 'Value', 'Gain', 'Gain %', 'CAGR', 'Post-tax CAGR', 'Share', 'Held', 'Tax'],
    mf.funds.map((f) => [
      `<span title="${esc(f.fund)}">${esc(f.short)}</span>`,
      esc(f.category),
      esc(f.verdict.label),
      inr(f.invested),
      inr(f.value),
      priced(f) ? `<span class="${cls(f.pnl)}">${inr(f.pnl)}</span>` : '–',
      priced(f) ? `<span class="${cls(f.pnl)}">${pct(f.pnlPct)}</span>` : '–',
      f.cagr === null ? '–' : pctPlain(f.cagr),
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
  const income = (m) => sumEx(m.creditByCategory);
  const idx = months.findIndex((m) => m.month === state.month);
  const m = months[idx];
  const s = spend(m);
  const inc = income(m);
  const prev = months.slice(Math.max(0, idx - 3), idx);
  const avg = prev.length ? prev.reduce((a, x) => a + spend(x), 0) / prev.length : null;
  const net = inc - s;
  $('sp-tiles').innerHTML = [
    tile('Income', fmt(inc, true), 'excl. transfers & redemptions', 'muted'),
    tile('Spend', fmt(s, true), avg ? `${pct(s / avg - 1, 0)} vs prior 3-mo avg` : '', avg ? (s > avg ? 'down' : 'up') : ''),
    tile('Net', `<span class="${cls(net)}">${fmt(net, true)}</span>`),
    tile('Savings rate', inc > 0 ? pctPlain(net / inc, 0) : '–', 'income minus spend', 'muted'),
  ].join('');

  columns($('sp-monthly'), months.map((x) => ({ label: monthLabel(x.month), value: spend(x), active: x.month === state.month, month: x.month })), {
    format: fmt,
    onClick: (it) => { state.month = it.month; state.txCategory = ''; renderSpending(); },
  });

  const cats = Object.entries(m.categories).filter(([c]) => !ex.has(c)).sort((a, b) => b[1] - a[1]);
  $('sp-cat-title').textContent = `By category: ${monthLabel(state.month)}`;
  hBars($('sp-cats'), cats.map(([c, v]) => ({ label: c, value: v, tip: `<div class="t-title">${esc(c)}</div><div class="t-value">${esc(fmt(v))} · ${esc(pctPlain(s ? v / s : 0))}</div><div class="muted">Click to list these transactions</div>` })), {
    format: fmt,
    onClick: (it) => { state.txCategory = it.label; renderTransactions(); $('tx-table').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); },
  });

  renderTransactions();

  $('sp-exclude').innerHTML = data.categories.map((c) => `<label><input type="checkbox" value="${esc(c)}" ${ex.has(c) ? 'checked' : ''}/>${esc(c)}</label>`).join('');
  $('sp-exclude').querySelectorAll('input').forEach((inp) => (inp.onchange = () => {
    const set = getExcluded(cur);
    inp.checked ? set.add(inp.value) : set.delete(inp.value);
    localStorage.setItem(exclKey(cur), JSON.stringify([...set]));
    renderSpending();
  }));
}

function renderTransactions() {
  const data = (DATA.spending || {})[state.currency];
  if (!data) { $('tx-table').innerHTML = ''; return; }
  const ex = getExcluded(state.currency);
  const fmt = (v) => (v ? money(v, state.currency) : '');
  const inMonth = data.transactions.filter((t) => t.month === state.month);

  const cats = [...new Set(inMonth.map((t) => t.category))].sort();
  if (state.txCategory && !cats.includes(state.txCategory)) state.txCategory = '';
  $('tx-cat').innerHTML = ['<option value="">All categories</option>', ...cats.map((c) => `<option value="${esc(c)}" ${c === state.txCategory ? 'selected' : ''}>${esc(c)}${ex.has(c) ? ' (excluded)' : ''}</option>`)].join('');
  $('tx-cat').onchange = (e) => { state.txCategory = e.target.value; renderTransactions(); };
  $('tx-search').value = state.txSearch;
  $('tx-search').oninput = (e) => { state.txSearch = e.target.value; renderTransactions(); };

  const q = state.txSearch.trim().toLowerCase();
  const rows = inMonth.filter((t) => (!state.txCategory || t.category === state.txCategory) && (!q || `${t.description} ${t.category} ${t.account}`.toLowerCase().includes(q)));
  const out = rows.reduce((a, t) => a + t.debit, 0);
  const inn = rows.reduce((a, t) => a + t.credit, 0);
  $('tx-count').innerHTML = `<span class="muted">· ${monthLabel(state.month)} · ${rows.length} of ${inMonth.length} · out ${money(out, state.currency)} · in ${money(inn, state.currency)}</span>`;

  if (!rows.length) { $('tx-table').innerHTML = '<div class="empty" style="padding:12px">No matching transactions</div>'; return; }
  const day = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  $('tx-table').innerHTML = `<table><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Account</th><th>Debit</th><th>Credit</th></tr></thead><tbody>${rows
    .map((t) => `<tr class="${ex.has(t.category) ? 'excluded' : ''}"><td>${day(t.date)}</td><td class="desc">${esc(t.description)}</td><td>${esc(t.category)}${ex.has(t.category) ? '<span class="tag">excluded</span>' : ''}</td><td>${esc(t.account)}</td><td>${fmt(t.debit)}</td><td class="up">${fmt(t.credit)}</td></tr>`)
    .join('')}</tbody></table>`;
}

// ---------- load ----------

function renderAll() {
  const banners = (DATA.warnings || []).map((w) => `<div class="banner">${esc(w)}</div>`).join('');
  $('banners').innerHTML = banners;
  $('banners').style.display = banners ? 'grid' : 'none';
  $('banners').style.gap = '8px';
  renderMessages();
  renderNetWorth();
  renderAllocation();
  renderEquity();
  renderMF();
  renderRetirement();
  renderSpending();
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

let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => DATA && renderAll(), 150);
});

load();
