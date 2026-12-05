import { lineChart, hBars, segBar, columns, esc } from './charts.js';

const $ = (id) => document.getElementById(id);
let DATA = null;
const state = { range: '1Y', currency: 'INR', month: null };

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
  $('mf-tiles').innerHTML = [
    tile('Current value', inr(mf.value, true)),
    tile('Invested', inr(mf.invested, true)),
    tile('Unrealised gain', `<span class="${cls(mf.pnl)}">${inr(mf.pnl, true)}</span>`, pct(mf.pnlPct), cls(mf.pnl)),
    tile('Annualised (lot-weighted)', mf.weightedCagr === null ? '–' : pctPlain(mf.weightedCagr)),
    tile('Long-term (LTCG) value', inr(mf.ltcgValue, true), `Gain ${inr(mf.ltcgGain, true)}`, 'muted'),
    tile('Short-term value', inr(mf.stcgValue, true)),
  ].join('');
  hBars($('mf-chart'), mf.funds.map((f) => ({
    label: f.fund,
    value: f.value,
    tip: `<div class="t-title">${esc(f.fund)}</div><div class="t-value">${esc(inr(f.value))} · ${esc(pctPlain(f.share))} of MF</div><div>Gain ${esc(inr(f.pnl))} (${esc(pct(f.pnlPct))})</div>`,
  })), { format: inr, labelWidth: 170 });
  $('mf-table').innerHTML = table(
    ['Fund', 'Lots', 'Invested', 'Value', 'Gain', 'Gain %', 'Share', 'LTCG value', 'First buy'],
    mf.funds.map((f) => [esc(f.fund), f.lots, inr(f.invested), inr(f.value), `<span class="${cls(f.pnl)}">${inr(f.pnl)}</span>`, `<span class="${cls(f.pnl)}">${pct(f.pnlPct)}</span>`, pctPlain(f.share), inr(f.ltcgValue), esc(f.firstDate || '–')]),
  );
  $('mf-soon').innerHTML = mf.soonLtcg.length
    ? `<h3 class="sub" style="margin:16px 0 8px">Lots turning long-term within 30 days</h3>${table(['Fund', 'Bought', 'Value', 'Days to LTCG'], mf.soonLtcg.map((l) => [esc(l.fund), esc(l.date || '–'), inr(l.value), l.daysToLtcg]))}`
    : '';
}

const ZONE_STYLE = {
  'In buy zone': 'var(--status-good)',
  'Below buy zone': 'var(--status-good)',
  'At/below bear case': 'var(--status-warning)',
  'Above buy zone': 'var(--other)',
};
function renderWatchlist() {
  const wl = DATA.watchlist;
  if (!wl || !wl.items.length) { $('wl-table').innerHTML = '<div class="empty">No watchlist data</div>'; return; }
  const p = (v) => (v === null ? '–' : v.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
  $('wl-table').innerHTML = table(
    ['Stock', 'CMP', 'Buy zone', 'Signal', 'Fall needed to buy zone', 'Upside to base', 'Upside to bull', 'Downside to bear', 'P/E'],
    wl.items.map((w) => [
      `${esc(w.name)} <span class="muted">${esc(w.symbol)}</span>`,
      p(w.cmp),
      `${p(w.buyLow)} – ${p(w.buyHigh)}`,
      `<span class="zone"><span class="dot" style="background:${ZONE_STYLE[w.zone]}"></span>${esc(w.zone)}</span>`,
      w.toBuyZone ? `<span class="muted">${pct(w.toBuyZone)}</span>` : '–',
      `<span class="${cls(w.upsideBase)}">${pct(w.upsideBase)}</span>`,
      `<span class="${cls(w.upsideBull)}">${pct(w.upsideBull)}</span>`,
      `<span class="${cls(w.downsideBear)}">${pct(w.downsideBear)}</span>`,
      w.pe === null ? '–' : w.pe.toFixed(1),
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
  // Default to the last complete month - the current month is only partially through.
  const thisMonth = new Date().toISOString().slice(0, 7);
  const isPartial = (ym) => ym === thisMonth;
  if (!state.month || !months.find((m) => m.month === state.month)) {
    const last = months[months.length - 1].month;
    state.month = isPartial(last) && months.length > 1 ? months[months.length - 2].month : last;
  }
  $('sp-month').innerHTML = [...months].reverse().map((m) => `<option value="${m.month}" ${m.month === state.month ? 'selected' : ''}>${monthLabel(m.month)}${isPartial(m.month) ? ' (to date)' : ''}</option>`).join('');
  $('sp-month').onchange = (e) => { state.month = e.target.value; renderSpending(); };

  const spend = (m) => Object.entries(m.categories).reduce((a, [c, v]) => a + (ex.has(c) ? 0 : v), 0);
  const idx = months.findIndex((m) => m.month === state.month);
  const m = months[idx];
  const s = spend(m);
  const prev = months.slice(Math.max(0, idx - 3), idx);
  const avg = prev.length ? prev.reduce((a, x) => a + spend(x), 0) / prev.length : null;
  const net = m.credit - s;
  $('sp-tiles').innerHTML = [
    tile('Money in', fmt(m.credit, true)),
    tile('Spend', fmt(s, true), avg ? `${pct(s / avg - 1, 0)} vs prior 3-mo avg` : '', avg ? (s > avg ? 'down' : 'up') : ''),
    tile('Net', `<span class="${cls(net)}">${fmt(net, true)}</span>`),
    tile('Savings rate', m.credit ? pctPlain(net / m.credit, 0) : '–', 'money in minus spend', 'muted'),
  ].join('');

  columns($('sp-monthly'), months.map((x) => ({ label: monthLabel(x.month), value: spend(x), active: x.month === state.month, month: x.month })), {
    format: fmt,
    onClick: (it) => { state.month = it.month; renderSpending(); },
  });

  const cats = Object.entries(m.categories).filter(([c]) => !ex.has(c)).sort((a, b) => b[1] - a[1]);
  $('sp-cat-title').textContent = `By category: ${monthLabel(state.month)}`;
  hBars($('sp-cats'), cats.map(([c, v]) => ({ label: c, value: v, tip: `<div class="t-title">${esc(c)}</div><div class="t-value">${esc(fmt(v))} · ${esc(pctPlain(s ? v / s : 0))}</div>` })), { format: fmt });

  $('sp-exclude').innerHTML = data.categories.map((c) => `<label><input type="checkbox" value="${esc(c)}" ${ex.has(c) ? 'checked' : ''}/>${esc(c)}</label>`).join('');
  $('sp-exclude').querySelectorAll('input').forEach((inp) => (inp.onchange = () => {
    const set = getExcluded(cur);
    inp.checked ? set.add(inp.value) : set.delete(inp.value);
    localStorage.setItem(exclKey(cur), JSON.stringify([...set]));
    renderSpending();
  }));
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
  renderWatchlist();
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
