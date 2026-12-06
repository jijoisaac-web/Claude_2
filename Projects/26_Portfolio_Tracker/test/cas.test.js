import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCasSummary, parseCasTransactions, casInsights, xirr, fdValue, matchName, txKind } from '../src/cas.js';

const DAY = 86400000;
const YEAR = 365.25 * DAY;

// Synthetic report in the CAS layout: a personal header block, then the table.
const header = [['Name', 'Test Person'], ['PAN', 'XXXXX0000X'], [' ', ' '], ['From Date', '01-Jan-2024'], ['To Date', '01-Jan-2026 '], []];
const summaryRows = [...header,
  ['Total Investments', 'Current Portfolio Value', 'Profit/Loss'], [1, 2, 3], [],
  ['Scheme Name', 'AMC Name', 'Category', 'Folio No.', 'Invested Value', 'Current Value', 'Returns', 'Units'],
  ['Acme Midcap Fund - Direct Growth', 'Acme MF', 'EQUITY', '123', '200000', '260000', '60000', '200.000'],
  ['Beta Flexi Cap Fund - Direct Plan', 'Beta MF', 'EQUITY', '456', '0', '0', '0', '0.000'],
];
const txRows = [...header,
  ['Scheme Name', 'Transaction Description', 'Date', 'NAV', 'Units', 'Amount'],
  ['Acme Midcap Fund - Direct Growth', 'Address Updated from KRA Data', '05-JAN-2024', '0', '0', '0'],
  ['Acme Midcap Fund - Direct Growth', 'Purchase Trxn.Ref.No.12345678/HDFC Bank Ltd', '01-JAN-2025', '1000', '100.000', '100000'],
  ['Beta Flexi Cap Fund - Direct Plan', 'Purchase - via Internet', '01-FEB-2024', '50', '2000.000', '100000'],
  ['Beta Flexi Cap Fund - Direct Plan', 'Purchase (Continuous Offer)Credit Not Recd - HV trxns rejected', '02-FEB-2024', '50', '-2000.000', '-100000'],
  ['Beta Flexi Cap Fund - Direct Plan', 'Purchase - via Internet', '01-MAR-2024', '50', '2000.000', '100000'],
  ['Beta Flexi Cap Fund - Direct Plan', 'Redemption - via MFCentral - FCM-99 less TDS', '01-MAR-2025', '55', '-2000.000', '-110000'],
];

test('xirr and fdValue', () => {
  const t0 = Date.UTC(2024, 0, 1);
  const r = xirr([{ t: t0, amount: -100 }, { t: t0 + YEAR, amount: 110 }]);
  assert.ok(Math.abs(r - 0.1) < 1e-4, `xirr ${r}`);
  assert.equal(xirr([{ t: t0, amount: -100 }]), null);
  assert.ok(Math.abs(fdValue([{ t: t0, amount: -100 }], 0.07, t0 + YEAR) - 107) < 1e-6);
});

test('parses the CAS tabs, skipping the personal header block', () => {
  const s = parseCasSummary(summaryRows);
  assert.equal(s.length, 2);
  assert.equal(s[0].units, 200);
  const tx = parseCasTransactions(txRows);
  assert.equal(tx.fromDate, '2024-01-01');
  assert.equal(tx.txs.length, 5, 'zero-unit admin lines dropped');
  assert.deepEqual(tx.txs.map((t) => t.kind), ['buy', 'reversal', 'buy', 'buy', 'sell']);
  assert.equal(tx.txs.at(-1).amount, -110000);
  assert.ok(!JSON.stringify(tx).includes('XXXXX0000X'));
  assert.equal(txKind('Address Updated', 0), null);
});

test('casInsights: opening units at the report start, XIRR, FD comparison, closed funds', async () => {
  const live = [{ fund: 'Acme Midcap', short: 'Acme Midcap', schemeCode: 1, schemeName: 'Acme Midcap Fund - Direct Plan - Growth', liveNav: 1300, navDate: '2026-01-01' }];
  const c = await casInsights(parseCasSummary(summaryRows), parseCasTransactions(txRows), {
    live,
    sheetFunds: [{ fund: 'Acme Midcap Fund Direct Growth', short: 'Acme Midcap', units: 150, nav: 1300 }],
    openingNav: async (code, date) => (code === 1 && date === '2024-01-01' ? 800 : null),
    now: Date.UTC(2026, 0, 1),
  });
  const acme = c.funds.find((f) => f.short === 'Acme Midcap');
  assert.equal(acme.opening.units, 100);
  assert.equal(acme.opening.nav, 800);
  assert.equal(acme.value, 260000);
  assert.ok(acme.xirr > 0.2 && acme.xirr < 0.4, `xirr ${acme.xirr}`);
  assert.ok(acme.vsFd > 0);
  const beta = c.funds.find((f) => /Beta/.test(f.short));
  assert.equal(beta.open, false);
  assert.ok(Math.abs(beta.xirr - 0.1) < 0.01, `closed fund xirr ${beta.xirr}`);
  assert.match(c.warnings.join(' '), /sheet has 150\.000 units but the CAS has 200\.000/);
  assert.equal(c.months[0].month, '2024-02');
  assert.equal(c.months[0].buy, 0, 'bounced purchase nets off');
  assert.ok(c.totals.xirr > 0);
});

test('matchName keeps similar funds apart', () => {
  const c = ['Kotak Midcap Fund - Direct Plan - Growth', 'Kotak Multicap Fund - Direct Plan - Growth', 'Nippon India Growth Mid Cap Fund - Direct Plan Growth Plan - Growth Option'];
  assert.equal(matchName('Kotak Multi Cap Fund Direct Plan - Growth', c), c[1]);
  assert.equal(matchName('Kotak Mid Cap Fund Direct Growth', c), c[0]);
  assert.equal(matchName('Axis Mid Cap Fund - Direct Growth', c), null);
});
