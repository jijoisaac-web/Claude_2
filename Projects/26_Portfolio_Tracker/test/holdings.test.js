import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, latestHoldings, analyseHoldings } from '../public/holdings.js';

const H = 'fund_code,fund_name,fund_category,month_end,isin,security_name,nse_symbol,market_value_lakh,quantity,pct_of_fund,asset_group,asset_subgroup,mapping_category,mapping_reason,isin_as_filed,instrument_name_as_filed,amfi_ssd_fund_id,isin_type';
const row = (code, name, month, isin, sym, pct, group = 'Equity', filed = sym + ' Limited') => `${code},${name},midcap,${month},${isin},"${sym}, EQ",${sym},1,1,${pct},${group},x,,,${isin},${filed},1,ISIN`;

test('parseCsv handles quotes, commas and doubled quotes', () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n'), [['a', 'b, c', 'say "hi"'], ['1', '2', '3']]);
});

test('latestHoldings keeps only each fund\'s newest month', () => {
  const csv = [H,
    row('AX', 'Axis Midcap Fund', '2026-09-30', 'I1', 'OLD', 50),
    row('AX', 'Axis Midcap Fund', '2026-10-31', 'I1', 'AAA', 60),
    row('AX', 'Axis Midcap Fund', '2026-10-31', 'I2', 'BBB', 30),
    row('AX', 'Axis Midcap Fund', '2026-10-31', 'C1', 'TREPS', 10, 'Cash'),
  ].join('\n');
  const f = latestHoldings(csv);
  assert.equal(f.length, 1);
  assert.equal(f[0].month, '2026-10-31');
  assert.deepEqual(f[0].holdings.map((h) => h.symbol), ['AAA', 'BBB', 'TREPS']);
  assert.equal(f[0].holdings[0].pct, 0.6);
});

test('analyseHoldings: overlap, look-through with direct stocks, uncovered funds', () => {
  const csv = [H,
    row('AX', 'Axis Midcap Fund', '2026-10-31', 'I1', 'AAA', 60),
    row('AX', 'Axis Midcap Fund', '2026-10-31', 'I2', 'BBB', 40),
    row('KO', 'Kotak Mid Cap Fund', '2026-10-31', 'I1', 'AAA', 20),
    row('KO', 'Kotak Mid Cap Fund', '2026-10-31', 'I3', 'CCC', 80),
  ].join('\n');
  const a = analyseHoldings({ funds: latestHoldings(csv) }, [
    { short: 'Axis Midcap', fund: 'Axis Midcap Fund Direct Growth', value: 1000 },
    { short: 'Kotak Midcap', fund: 'Kotak Midcap Fund Direct Growth', value: 500 },
    { short: 'Quant Multi Cap', fund: 'quant Multi Cap Fund', value: 300 },
  ], [{ symbol: 'AAA', name: 'Aaa Limited', value: 100, kind: 'stock' }, { symbol: 'DELL', name: 'Dell Technologies', value: 900, kind: 'RSU' }]);
  assert.equal(a.covered.length, 2);
  assert.deepEqual(a.missing.map((m) => m.short), ['Quant Multi Cap']);
  assert.ok(Math.abs(a.pairs[0].overlap - 0.2) < 1e-9, 'min(60%, 20%) on the shared stock');
  assert.equal(a.pairs[0].shared, 1);
  const aaa = a.lookThrough.find((s) => s.symbol === 'AAA');
  assert.equal(aaa.viaMf, 1000 * 0.6 + 500 * 0.2);
  assert.equal(aaa.direct, 100);
  assert.equal(aaa.total, 800);
  assert.equal(a.lookThrough[0].symbol, 'DELL', 'RSU shows as a direct-only exposure');
  assert.equal(a.uniqueStocks, 3);
});
