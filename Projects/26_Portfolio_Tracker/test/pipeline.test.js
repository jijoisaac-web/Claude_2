import { test } from 'node:test';
import assert from 'node:assert/strict';
import { num, parseDate, parseNetWorthHistory, parseEquity, parseMutualFundTab, parseTransactions } from '../src/parse.js';
import { netWorthInsights, convertEquity, equityInsights, mutualFundInsights, retirementInsights, spendingInsights, buildMessages } from '../src/insights.js';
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
  const glitchy = s.History_Log_2.map((r) => [...r]);
  glitchy[50][0] = glitchy[50][0] * 0.2; // one bad day
  assert.equal(parseNetWorthHistory(glitchy).glitches.length, 1, 'one-day glitch dropped');
  const hist = parseNetWorthHistory(s.History_Log_2);
  assert.equal(hist.glitches.length, 0);
  assert.ok(hist.points.length > 400);
  assert.equal(hist.points.at(-1).date, '2026-12-05');
  const nw = netWorthInsights(hist);
  assert.ok(nw.total > 0);
  assert.ok(nw.allocation.length >= 5);
  assert.ok(Math.abs(nw.allocation.reduce((a, x) => a + x.share, 0) - 1) < 0.01);

  const parsed = parseEquity(s.Equity);
  assert.equal(parsed.length, 7, 'zero-qty and totals rows are skipped; the US stock is kept');
  assert.equal(parsed[0].mcap, 'Large Cap', 'LargeCap normalised');
  assert.equal(parsed[0].ticker, 'ALPHABK');
  const us = parsed.find((r) => r.currency === 'USD');
  assert.equal(us.ticker, 'USSTK');
  assert.equal(us.pnl, us.current - us.invested, 'US P/L computed, not read from a column');
  const warn = [];
  assert.equal(convertEquity(parsed, null, warn).length, 6, 'US stock dropped without a USD rate');
  assert.equal(warn.length, 1);
  const eqRows = convertEquity(parsed, { usdInr: 80 });
  const usInr = eqRows.find((r) => r.currency === 'USD');
  assert.equal(usInr.current, us.current * 80);
  assert.equal(usInr.ltp, us.ltp, 'native price kept for display');
  const eq = equityInsights(eqRows);
  assert.equal(eq.foreign.length, 1);

  const tab = parseMutualFundTab(s.MutualFund);
  const funds = tab.funds;
  assert.equal(funds.length, 7, 'INR fund block parsed up to its totals row');
  assert.ok(funds.every((f) => f.kind === 'MF' && f.currency === 'INR' && f.category && f.short));
  const missing = funds.find((f) => f.priceMissing);
  assert.ok(missing && missing.value === missing.invested, 'missing NAV valued at cost');
  const mf = mutualFundInsights(funds, { hurdle: 0.07 });
  assert.deepEqual(mf.missingPrices, [missing.short]);
  assert.ok(mf.estTax > 0);
  assert.equal(mf.soonLtcg.length, 1);
  assert.ok(mf.funds.every((f) => f.verdict && Array.isArray(f.notes) && f.notes.length > 0), 'every fund gets a verdict and notes');
  assert.ok(mf.categories.length >= 4 && mf.houses.length >= 4);

  // PRS and EPF blocks (MYR) are listed separately, converted at the sheet's own rate
  assert.equal(tab.retirement.length, 3);
  const prs = tab.retirement.filter((r) => r.kind === 'PRS');
  assert.equal(prs.length, 2);
  assert.deepEqual(prs.map((p) => p.holder), ['Alex', 'Sam']);
  assert.ok(Math.abs(prs[0].fx - 1176500 / 52995) < 1e-9 && prs[0].currency === 'MYR');
  const epf = tab.retirement.find((r) => r.kind === 'EPF');
  assert.equal(epf.holder, 'Alex Sample');
  assert.ok(Math.abs(epf.valueINR - 610500) < 1);
  const ret = retirementInsights(tab.retirement);
  assert.ok(ret.totalINR > 1_700_000 && ret.prs.value === 52995 && ret.epf.value === 27500);

  const tx = parseTransactions(s.BankDataINR);
  assert.ok(tx.every((t) => t.description), 'descriptions kept');
  const sp = spendingInsights(tx);
  assert.ok(sp.INR.months.length >= 8);
  assert.deepEqual(Object.keys(sp), ['INR']);
  assert.equal(sp.INR.transactions.length, tx.length);
  assert.ok(sp.INR.transactions[0].date >= sp.INR.transactions.at(-1).date, 'newest first');
  assert.equal(sp.INR.months.at(-1).partial, true, 'month with data only to the 5th is partial');

  const msgs = buildMessages({ netWorth: nw, equity: eq, mf, retirement: ret, spending: sp }, ['Savings']);
  assert.ok(msgs.length >= 5);
  for (const m of msgs) assert.ok(['warning', 'positive', 'info'].includes(m.level));
});

test('autoCategory tags uncategorised MF purchases and dividends', async () => {
  const { autoCategory } = await import('../src/parse.js');
  assert.equal(autoCategory('Uncategorized', 'EHDFC2C21H3VYO/BILLDKNIPPONINDIAMUT', 200000, 0), 'Mutual Fund');
  assert.equal(autoCategory('Uncategorized', 'YHDF2723187261/BILLDKKOTAKMAHINDRA', 20000, 0), 'Mutual Fund');
  assert.equal(autoCategory('', '0408726734 HDFC BANK FINAL DIV 2025-2026', 0, 500), 'Dividend');
  assert.equal(autoCategory('Uncategorized', 'KYQH/PAYUBHARTIAIRTELLIMI', 118, 0), 'Uncategorized');
  assert.equal(autoCategory('UPI', 'BILLDKNIPPONINDIAMUT', 5, 0), 'UPI');
});

test('rsuInsights keeps employer shares apart from equity', async () => {
  const { rsuInsights } = await import('../src/insights.js');
  const r = rsuInsights([{ ticker: 'DELL', name: 'Dell Technologies', exchange: 'NYSE', currency: 'USD', qty: 144, ltp: 355, avg: 45, fx: 90, nativeCurrent: 51120, nativeInvested: 6480, current: 51120 * 90, invested: 6480 * 90 }]);
  assert.equal(r.shares, 144);
  assert.equal(r.value, 51120 * 90);
  assert.ok(Math.abs(r.holdings[0].gainPct - (51120 / 6480 - 1)) < 1e-9);
  assert.equal(rsuInsights([]), null);
});
