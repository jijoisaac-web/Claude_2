import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickScheme, parseNavRows, navOn, trailingReturn, returnSince, drawdowns, benchmarkKey, marketMessages } from '../src/market.js';

const DAY = 86400000;
const YEAR = 365.25 * DAY;

test('pickScheme prefers the exact Direct-Growth scheme', () => {
  const candidates = [
    { schemeCode: 1, schemeName: 'Axis Large & Mid Cap Fund - Direct Plan - Growth Option' },
    { schemeCode: 2, schemeName: 'Axis Midcap Fund - Direct Plan - Growth Option' },
    { schemeCode: 3, schemeName: 'Axis Midcap Fund - Direct Plan - IDCW Option' },
    { schemeCode: 4, schemeName: 'Axis Midcap Fund - Regular Plan - Growth Option' },
  ];
  assert.equal(pickScheme('Axis Midcap Fund Direct Growth', candidates).code, 2);
  assert.equal(pickScheme('Something Else Entirely', candidates), null);
});

test('parseNavRows sorts oldest first and drops bad rows', () => {
  const s = parseNavRows([{ date: '03-12-2026', nav: '110' }, { date: '01-12-2026', nav: '100' }, { date: 'x', nav: '1' }, { date: '02-12-2026', nav: '0' }]);
  assert.equal(s.length, 2);
  assert.equal(s[0].nav, 100);
  assert.equal(s[1].t, Date.UTC(2026, 11, 3));
});

// A synthetic fund growing 10% a year for 6 years, with a 20% dip in year 5.
function series() {
  const out = [];
  const start = Date.UTC(2020, 0, 1);
  for (let d = 0; d <= 6 * 365; d += 7) {
    const t = start + d * DAY;
    let nav = 100 * Math.pow(1.1, (t - start) / YEAR);
    if (d > 4 * 365 && d < 4.5 * 365) nav *= 0.8;
    out.push({ t, nav });
  }
  return out;
}

test('trailing returns, returnSince and drawdowns', () => {
  const s = series();
  assert.ok(Math.abs(trailingReturn(s, 3) - 0.1) < 0.005, 'about 10% CAGR');
  assert.equal(trailingReturn(s, 10), null, 'history too short');
  const since = returnSince(s, s[0].t + 2 * YEAR);
  assert.ok(Math.abs(since.cagr - 0.1) < 0.005);
  const dd = drawdowns(s, 3);
  assert.ok(dd.maxDrawdown < -0.15 && dd.maxDrawdown > -0.25, `dip captured: ${dd.maxDrawdown}`);
  assert.ok(Math.abs(dd.fromHigh) < 0.01, 'at its 1-year high');
  assert.equal(navOn(s, s[0].t - 30 * DAY), null);
});

test('benchmarkKey maps AMFI categories', () => {
  assert.equal(benchmarkKey('Equity Scheme - Mid Cap Fund'), 'mid');
  assert.equal(benchmarkKey('Equity Scheme - Large & Mid Cap Fund'), 'broad');
  assert.equal(benchmarkKey('Equity Scheme - Large Cap Fund'), 'large');
  assert.equal(benchmarkKey('Equity Schemes - Small Cap Fund'), 'small');
  assert.equal(benchmarkKey('Equity Scheme - Flexi Cap Fund'), 'broad');
  assert.equal(benchmarkKey('Hybrid Scheme - Multi Asset Allocation'), null);
});

test('marketMessages reports fund choice and laggards', () => {
  const market = {
    totals: { liveValue: 105, sheetValue: 100, navDate: '2026-12-03', matched: 2, comparedCount: 2, selectionEdge: -5000 },
    funds: [
      { short: 'A', vsIndex3y: -0.05, benchmark: 'Nifty 50', fromHigh: -0.2 },
      { short: 'B', vsIndex3y: 0.03, benchmark: 'Nifty 500', fromHigh: -0.01 },
    ],
    fx: { rate: 23 },
  };
  const msgs = marketMessages(market, { fx: 22, totalINR: 1e6 });
  const text = msgs.map((m) => m.text).join(' | ');
  assert.match(text, /cost about ₹5,000/);
  assert.match(text, /Trailing their index.*A/);
  assert.match(text, /Beating their index.*B/);
  assert.match(text, /below their 1-year high: A/);
  assert.match(text, /today's rate is ₹23\.00/);
  assert.deepEqual(marketMessages(null), []);
});

test('costDateReturn annualises from when the NAV equalled your average cost', async () => {
  const { costDateReturn } = await import('../src/market.js');
  const s = series(); // ~10% a year from 2020
  const last = s.at(-1);
  const now = last.t;
  // Bought first in 2020 but most money went in later: average cost = NAV in early 2023.
  const avgNav = 100 * Math.pow(1.1, 3);
  const r = costDateReturn(s, { date: '2020-01-01', units: 100, invested: 100 * avgNav }, now);
  assert.ok(r && r.date.startsWith('2023'), `cost date ${r?.date}`);
  assert.ok(Math.abs(r.cagr - 0.1) < 0.02, `cagr ${r.cagr}`);
  assert.equal(costDateReturn(s, { date: '2020-01-01', units: 0, invested: 1 }, now), null);
});
