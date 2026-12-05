// Synthetic data shaped like the Finance sheet's tabs (raw Sheets API rows). All values are
// invented - used for local development and demos when MOCK_DATA=true.

function rng(seed) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const pad = (n) => String(n).padStart(2, '0');
const ddmmyyyy = (d) => `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
const ymdhms = (d) => `${d.toISOString().slice(0, 10)} 09:09:58`;

export function sampleSheets(today = new Date()) {
  const r = rng(42);
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));

  // History_Log_2 - newest first, like the real tab
  const assets = ['Cash Savings', 'Cash Current', 'Employer Stock', 'EPF', 'Equity', 'Fixed Deposit', 'Loan', 'Mutual Funds', 'NRO', 'Retirement', 'Bonds'];
  const base = [900000, 15000, 3800000, 520000, 2300000, 2000000, 0, 11500000, 0, 950000, 0];
  const history = [['Grand Total', 'Timestamp', ...assets]];
  const days = 420;
  const vals = [...base];
  const series = [];
  for (let i = days; i >= 0; i--) {
    vals[2] *= 1 + (r() - 0.48) * 0.03;
    vals[4] *= 1 + (r() - 0.47) * 0.012;
    vals[7] *= 1 + (r() - 0.46) * 0.008;
    vals[9] *= 1 + (r() - 0.45) * 0.006;
    vals[3] += 60;
    if (i % 30 === 0) vals[7] += 50000;
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - i);
    const parts = vals.map((v) => Math.round(v * 100) / 100);
    series.push([parts.reduce((a, b) => a + b, 0), ymdhms(d), ...parts]);
  }
  history.push(...series.reverse());

  // Equity
  const equity = [['BROKER', 'Ticker', 'Quantity', 'Avg Price', 'Invested', 'LTP', 'Current', 'Dividend', 'PROFIT', 'PROFIT %', 'Brokerage', 'Final P/L', 'ROE', 'Years', 'CAGR', 'Sector', 'Market Cap']];
  const stocks = [
    ['ALPHA BANK', 'NSE:ALPHABK', 1500, 750, 862, 'Large Cap'],
    ['BETA PHARMA', 'NSE:BETAPH', 675, 416, 377, 'Small Cap'],
    ['GAMMA AUTO', 'NSE:GAMAUTO', 120, 2100, 2460, 'Mid Cap'],
    ['DELTA IT', 'NSE:DELTAIT', 300, 1450, 1612, 'Large Cap'],
    ['EPSILON CHEM', 'NSE:EPSCHEM', 400, 540, 498, 'Small Cap'],
    ['ZETA ENERGY', 'NSE:ZETAEN', 900, 210, 288, 'Mid Cap'],
    ['SOLD STOCK', 'NSE:SOLD', 0, 2169, 2042, 'Small Cap'],
  ];
  for (const [n, t, q, avg, ltp, cap] of stocks) {
    const inv = q * avg;
    const cur = q * ltp;
    const pnl = cur - inv;
    const brk = inv * 0.003;
    equity.push([n, t, q, avg, inv, ltp, cur, 0, pnl, inv ? pnl / inv : 0, brk, pnl - brk, inv ? (pnl - brk) / inv : 0, 1.5, inv ? (cur / inv) ** (1 / 1.5) - 1 : '#NUM!', '', cap]);
  }
  equity.push(['', '', '', 'TOTAL', 9999999, '', 9999999]); // totals row without ticker - must be ignored

  // MutualFund - one row per fund, a totals row, then a second block (other currency) that must be ignored
  const mf = [['Current Date'], [ddmmyyyy(end)], [], [], [], ['Start Date', 'Google Ticker', 'FundHouse', 'Plan ', 'Name', 'NAV', 'Months', 'SIP', 'Lumpsum', 'Investment', 'Units', 'Liquidate', 'Profit/Loss', 'Return(%)', 'Avg NAV', 'Days HOLD', 'Years', 'CAGR', 'LTCG', 'STCG', 'Tax-LTCG', 'Tax-STCG', 'Total Tax ']];
  const funds = [
    ['Alpha Flexi Cap Fund Direct Growth', 148, 84, 1300, 950000],
    ['Beta Small Cap Fund Direct Growth', 156, 122, 1250, 980000],
    ['Gamma Multi Cap Fund Direct Growth', 725, 719, 1240, 600000],
    ['Delta Mid Cap Fund Direct Growth', 165, 146, 1200, 1600000],
    ['Epsilon Large Cap Fund Direct Growth', 107, 96, 1060, 2000000],
    ['Zeta Value Fund Direct Growth', 52, 47, 350, 400000],
    ['Eta Multi Asset Fund Direct Growth', '#N/A', 166, 960, 1400000],
  ];
  for (const [name, nav, avgNav, days, invested] of funds) {
    const d = new Date(end);
    d.setUTCDate(d.getUTCDate() - days);
    const units = invested / avgNav;
    const value = typeof nav === 'number' ? units * nav : '#N/A';
    const pnl = typeof value === 'number' ? value - invested : '#N/A';
    const years = days / 365;
    const cagr = typeof value === 'number' ? (value / invested) ** (1 / years) - 1 : '#N/A';
    const ltcg = days > 365 ? 1 : 0;
    const tax = typeof pnl === 'number' ? Math.max(0, pnl) * (ltcg ? 0.125 : 0.2) : 0;
    mf.push([ddmmyyyy(d), 'MUTF_IN:X', name.split(' ')[0], 'DIRECT ', name, nav, '', 0, invested, invested, units, value, pnl, typeof pnl === 'number' ? pnl / invested : '#N/A', avgNav, days, years, cagr, ltcg, 1 - ltcg, ltcg ? tax : 0, ltcg ? 0 : tax, tax]);
  }
  mf.push(['', '', '', '', '', '', '', '', '', 7930000, '', 9999999]);
  mf.push([], ['Start Date', 'Google Ticker', 'FundHouse', 'Plan ', 'Name', 'NAV', 'Months', 'SIP', 'Lumpsum', 'Investment', 'Units', 'Evaluation']);
  mf.push(['22/12/2021', '', 'PRS FUND', 'PRS', 'Other currency fund', 0.61, 0, 250, 0, 17500, 43575, 26611]);

  // TRacker
  const tracker = [['Stock Name', 'NSE Symbol', 'CMP', 'Buy Low', 'Buy High', 'Bull Case', 'Base Case', 'Bear Case', 'P/E', 'Growth', 'Status', 'Upside', 'ROCE', 'ALERT']];
  for (const [n, s, cmp, bl, bh, bull, b, bear, pe, g] of [
    ['Kappa Electronics', 'KAPPA', 2747, 2200, 2500, 4000, 3200, 1800, 70, 5],
    ['Lambda Tech', 'LAMBDA', 1480, 1400, 1550, 2200, 1800, 1200, 26, 5],
    ['Mu Power', 'MUPWR', 248, 250, 280, 450, 350, 200, 10, 4],
    ['Nu Finance', 'NUFIN', 612, 520, 560, 900, 720, 450, 18, 3],
    ['Xi Retail', 'XIRET', 185, 200, 230, 340, 280, 190, 33, 4],
  ]) tracker.push([n, s, cmp, bl, bh, bull, b, bear, pe, g, '', b / cmp - 1, '', '']);

  // BankDataINR / MYR_Track
  const cats = [['Groceries', 9000], ['UPI', 12000], ['Medical', 3000], ['Utilities', 4500], ['Brokerage', 60], ['Dining', 5000], ['Savings', 50000]];
  const inr = [['Date', 'Description', 'Category', 'Account', 'Debit', 'Credit', 'Month', 'Week', 'Closing Balance', 'Net Change']];
  const myr = [['Month', 'Date', 'Description', 'Category', 'Account', 'Debit', 'Credit', 'Net']];
  for (let m = 8; m >= 0; m--) {
    const d0 = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - m, 1));
    inr.push([ddmmyyyy(new Date(d0.getTime() + 86400000)), 'NEFT SALARY', 'Salary', 'HDFC', 0, 180000, '', '', '', 180000]);
    inr.push([ddmmyyyy(new Date(d0.getTime() + 4 * 86400000)), 'FD INTEREST', 'FD Interest', 'HDFC', 0, 14000, '', '', '', 14000]);
    for (const [c, amt] of cats) {
      const n = c === 'Savings' ? 1 : 3;
      for (let k = 0; k < n; k++) {
        const day = new Date(d0.getTime() + (3 + Math.floor(r() * 24)) * 86400000);
        if (day > end) continue;
        const v = Math.round((amt / n) * (0.6 + r() * 0.8));
        inr.push([ddmmyyyy(day), `${c.toUpperCase()} TXN`, c, 'HDFC', v, 0, '', '', '', -v]);
      }
    }
    myr.push(['', ddmmyyyy(new Date(d0.getTime() + 86400000)), 'Salary', 'Salary', 'Maybank', 0, 14000, 14000]);
    for (const [c, amt] of [['Rent', 3200], ['Groceries', 1200], ['Dining', 600], ['Transport', 400]]) {
      const v = Math.round(amt * (0.8 + r() * 0.4));
      myr.push(['', ddmmyyyy(new Date(d0.getTime() + 10 * 86400000)), c, c, 'Maybank', v, 0, -v]);
    }
  }

  return { History_Log_2: history, Equity: equity, MutualFund: mf, TRacker: tracker, BankDataINR: inr, MYR_Track: myr };
}
