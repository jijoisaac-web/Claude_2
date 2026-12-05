import { test } from 'node:test';
import assert from 'node:assert/strict';
import { num, parseDate, parseNetWorthHistory, parseEquity, parseMutualFundLots, parseWatchlist, parseTransactions } from '../src/parse.js';
import { netWorthInsights, equityInsights, mutualFundInsights, watchlistInsights, spendingInsights, buildMessages } from '../src/insights.js';
import { sampleSheets } from '../fixtures/sample.js';

test('num handles sheet formats', () => {
  assert.equal(num('₹1,500.00'), 1500);
  assert.equal(num('-₹800.00'), -800);
  assert.equal(num('RM210,325.99'), 210325.99);
  assert.equal(num('14.59%'), 0.1459);
  assert.equal(num('(250)'), -250);
  assert.equal(num('#NUM!'), null);
  assert.equal(num(''), null);
  assert.equal(num(42), 42);
});

test('parseDate handles sheet formats', () => {
  assert.equal(parseDate('2026-12-05 09:09:58').toISOString().slice(0, 10), '2026-12-05');
  assert.equal(parseDate('05/12/2026').toISOString().slice(0, 10), '2026-12-05');
  assert.equal(parseDate('09/11/2026').toISOString().slice(0, 10), '2026-11-09');
  assert.equal(parseDate('Nov 2026'), null);
});

test('full pipeline on sample data', () => {
  const s = sampleSheets(new Date('2026-12-05T00:00:00Z'));
  const hist = parseNetWorthHistory(s.History_Log_2);
  assert.ok(hist.points.length > 400);
  assert.equal(hist.points.at(-1).date, '2026-12-05');
  const nw = netWorthInsights(hist);
  assert.ok(nw.total > 0);
  assert.ok(nw.allocation.length >= 5);
  assert.ok(Math.abs(nw.allocation.reduce((a, x) => a + x.share, 0) - 1) < 0.01);

  const eqRows = parseEquity(s.Equity);
  assert.equal(eqRows.length, 6, 'zero-qty and totals rows are skipped');
  assert.equal(eqRows[0].ticker, 'ALPHABK');
  const eq = equityInsights(eqRows);

  const lots = parseMutualFundLots(s.MF_History);
  assert.equal(lots.length, 20);
  assert.ok(lots[0].date && lots[0].invested > 1000, 'date and invested columns disambiguated');
  const mf = mutualFundInsights(lots);
  assert.equal(mf.soonLtcg.length, 5);

  const wl = watchlistInsights(parseWatchlist(s.TRacker));
  assert.equal(wl.items.find((w) => w.symbol === 'LAMBDA').zone, 'In buy zone');
  assert.equal(wl.items.find((w) => w.symbol === 'MUPWR').zone, 'Below buy zone');
  assert.equal(wl.items.find((w) => w.symbol === 'XIRET').zone, 'At/below bear case');

  const tx = [...parseTransactions(s.BankDataINR, 'INR'), ...parseTransactions(s.MYR_Track, 'MYR')];
  const sp = spendingInsights(tx);
  assert.ok(sp.INR.months.length >= 8);
  assert.ok(sp.MYR.months.length >= 8);

  const msgs = buildMessages({ netWorth: nw, equity: eq, mf, watchlist: wl, spending: sp }, ['Savings']);
  assert.ok(msgs.length >= 5);
  for (const m of msgs) assert.ok(['warning', 'positive', 'info'].includes(m.level));
});
