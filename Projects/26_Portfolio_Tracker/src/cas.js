// Mutual-fund transactions from a CAS "detailed report" (MFCentral / CAMS / KFintech), imported
// into the Finance sheet as the tabs "Portfolio Details" and "Transaction Details".
// Only scheme names, dates, units, NAVs and amounts are used. The report's header block (name,
// PAN, mobile, email) and folio numbers are skipped and never reach the payload.

import { num, parseDate, findHeaderRow, col } from './parse.js';

const DAY = 86400000;
const YEAR = 365.25 * DAY;
const str = (v) => (v === null || v === undefined ? '' : String(v).trim());
const iso = (d) => d.toISOString().slice(0, 10);

/** "From Date" / "To Date" from the report's header block. */
function headerDate(rows, label) {
  for (const r of rows.slice(0, 12)) {
    if (new RegExp(`^${label}`, 'i').test(str(r?.[0]))) {
      const d = parseDate(r[1]);
      return d ? iso(d) : null;
    }
  }
  return null;
}

/** Portfolio Details tab -> [{scheme, category, invested, current, units}]. */
export function parseCasSummary(rows) {
  const hi = findHeaderRow(rows, [/^scheme name/, /^units/], 30);
  if (hi < 0) return [];
  const h = rows[hi];
  const c = {
    scheme: col(h, [/^scheme name/]),
    category: col(h, [/^category/]),
    invested: col(h, [/^invested/]),
    current: col(h, [/^current/]),
    units: col(h, [/^units/]),
  };
  return rows.slice(hi + 1)
    .filter((r) => str(r?.[c.scheme]))
    .map((r) => ({
      scheme: str(r[c.scheme]),
      category: str(r[c.category]),
      invested: num(r[c.invested]) ?? 0,
      current: num(r[c.current]) ?? 0,
      units: num(r[c.units]) ?? 0,
    }));
}

/** Kind of a transaction line: buy, sell, reversal (a purchase that bounced) or null (no units). */
export function txKind(desc, units) {
  if (!units) return null;
  if (/reject|reversal|credit not re/i.test(desc)) return 'reversal';
  return units > 0 ? 'buy' : 'sell';
}

/** Transaction Details tab -> {fromDate, toDate, txs:[{scheme, date, kind, desc, nav, units, amount}]} oldest first. */
export function parseCasTransactions(rows) {
  const out = { fromDate: headerDate(rows, 'from date'), toDate: headerDate(rows, 'to date'), txs: [] };
  const hi = findHeaderRow(rows, [/^scheme name/, /^transaction/, /^units/], 30);
  if (hi < 0) return out;
  const h = rows[hi];
  const c = {
    scheme: col(h, [/^scheme name/]),
    desc: col(h, [/^transaction/]),
    date: col(h, [/^date/]),
    nav: col(h, [/^nav/]),
    units: col(h, [/^units/]),
    amount: col(h, [/^amount/]),
  };
  for (const r of rows.slice(hi + 1)) {
    const scheme = str(r?.[c.scheme]);
    const d = parseDate(r?.[c.date]);
    const units = num(r?.[c.units]) ?? 0;
    const desc = str(r?.[c.desc]);
    const kind = txKind(desc, units);
    if (!scheme || !d || !kind) continue;
    out.txs.push({
      scheme,
      date: iso(d),
      kind,
      // Short description without reference numbers.
      desc: desc.replace(/\s*[-–]?\s*(Trxn\.?Ref\.?No\.?|FCM-|via)\s*.*$/i, '').replace(/\d{6,}/g, '').replace(/\s+/g, ' ').trim(),
      nav: num(r[c.nav]) ?? null,
      units,
      amount: Math.abs(num(r[c.amount]) ?? 0) * Math.sign(units),
    });
  }
  out.txs.sort((a, b) => a.date.localeCompare(b.date));
  return out;
}

/**
 * XIRR: the annual rate r at which sum(amount / (1+r)^years) = 0.
 * flows: [{t (ms), amount}] with money in as negative and money out (or value now) as positive.
 */
export function xirr(flows) {
  if (flows.length < 2 || !flows.some((f) => f.amount < 0) || !flows.some((f) => f.amount > 0)) return null;
  const t0 = Math.min(...flows.map((f) => f.t));
  const npv = (r) => flows.reduce((a, f) => a + f.amount / Math.pow(1 + r, (f.t - t0) / YEAR), 0);
  // Bisection on a bracket: robust and plenty fast for a few hundred flows.
  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  if (fLo * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fm = npv(mid);
    if (Math.abs(fm) < 1e-6) return mid;
    if (fLo * fm < 0) hi = mid;
    else { lo = mid; fLo = fm; }
  }
  return (lo + hi) / 2;
}

/** What the same cash flows would be worth in an FD at `rate`, compounded yearly, by `now`. */
export function fdValue(flows, rate, now) {
  return flows.reduce((a, f) => a - f.amount * Math.pow(1 + rate, (now - f.t) / YEAR), 0);
}

const tokens = (s) => s.toLowerCase()
  .replace(/\(.*?\)/g, ' ')
  .replace(/(multi|mid|small|large|flexi)cap/g, '$1 cap')
  .replace(/[^a-z0-9 ]/g, ' ')
  .split(/\s+/)
  .filter((t) => t && !['fund', 'direct', 'plan', 'growth', 'option', 'the', 'india', 'formerly'].includes(t));

/** Best match for `name` among `candidates` (by a `key` getter), or null. */
export function matchName(name, candidates, key = (x) => x) {
  const ta = tokens(name);
  const a = new Set(ta);
  let best = null;
  for (const c of candidates) {
    const tb = tokens(key(c));
    const b = new Set(tb);
    // Same fund house (first word) and at most one word different overall:
    // keeps "Kotak Mid Cap" apart from "Kotak Multi Cap", "Axis Mid Cap" from "Nippon Growth Mid Cap".
    if (!ta.length || ta[0] !== tb[0]) continue;
    const shared = [...a].filter((t) => b.has(t)).length;
    const diff = [...b].filter((t) => !a.has(t)).length + [...a].filter((t) => !b.has(t)).length;
    if (diff > 1 && !(shared >= 3 && diff <= 2)) continue;
    const score = shared * 2 - diff;
    if (!best || score > best.score) best = { item: c, score };
  }
  return best?.item ?? null;
}

/**
 * Builds the transactions view.
 * live: [{fund, short, schemeCode, liveNav, navDate}] from the market block (or sheet NAVs).
 * openingNav(code, isoDate): async NAV lookup for units held before the report's From Date.
 * sheetFunds: MutualFund tab rows, to check units against the sheet.
 */
export async function casInsights(summary, tx, { live = [], sheetFunds = [], openingNav, hurdle = 0.07, now = Date.now() } = {}) {
  if (!summary.length && !tx.txs.length) return null;
  const warnings = [];
  const schemes = [...new Set([...summary.map((s) => s.scheme), ...tx.txs.map((t) => t.scheme)])];
  const fromT = tx.fromDate ? Date.parse(tx.fromDate + 'T00:00:00Z') : null;
  const funds = [];
  const allFlows = [];
  const allFd = [];

  for (const scheme of schemes) {
    const s = summary.find((x) => x.scheme === scheme);
    const txs = tx.txs.filter((t) => t.scheme === scheme);
    const txUnits = txs.reduce((a, t) => a + t.units, 0);
    const units = s ? s.units : Math.max(0, txUnits);
    const opening = units - txUnits > 0.001 ? units - txUnits : 0;
    if (units < 0.001 && !txs.length) continue;

    const m = matchName(scheme, live, (x) => x.schemeName || x.fund);
    const sheet = matchName(scheme, sheetFunds, (x) => x.fund);
    const short = m?.short || sheet?.short || scheme.replace(/\s*\(.*$/, '').replace(/\s+Fund\b.*$/i, '').replace(/\s*-.*$/, '').trim();
    const flows = txs.map((t) => ({ t: Date.parse(t.date + 'T00:00:00Z'), amount: -t.amount }));

    let openingInfo = null;
    if (opening) {
      const nav = m && fromT && openingNav ? await openingNav(m.schemeCode, tx.fromDate).catch(() => null) : null;
      if (nav) {
        openingInfo = { units: opening, nav, date: tx.fromDate, value: opening * nav };
        flows.unshift({ t: fromT, amount: -opening * nav });
      } else if (units > 0.001) {
        warnings.push(`${short}: ${opening.toFixed(3)} units were bought before ${tx.fromDate || 'the report start'} and their NAV then is unknown, so its XIRR is left out. Download the CAS from your first investment to include them.`);
      }
    }

    const nav = m?.liveNav ?? sheet?.nav ?? null;
    const value = nav ? units * nav : s?.current ?? 0;
    const valueT = m?.navDate ? Date.parse(m.navDate + 'T00:00:00Z') : now;
    const complete = !opening || !!openingInfo;
    // FD balance had the same money gone in and out of an FD instead.
    const fd = complete ? fdValue(flows, hurdle, valueT) : null;
    if (units > 0.001) flows.push({ t: valueT, amount: value });
    const rate = complete ? xirr(flows) : null;
    if (complete) {
      allFlows.push(...flows);
      allFd.push({ fd, value: units > 0.001 ? value : 0 });
    }
    const buys = txs.filter((t) => t.kind !== 'sell').reduce((a, t) => a + t.amount, 0);
    const sells = -txs.filter((t) => t.kind === 'sell').reduce((a, t) => a + t.amount, 0);

    if (sheet && units > 0.001 && Math.abs(sheet.units / units - 1) > 0.005) {
      warnings.push(`${short}: the sheet has ${sheet.units.toFixed(3)} units but the CAS has ${units.toFixed(3)}.`);
    }

    funds.push({
      scheme,
      short,
      fund: sheet?.fund || null,
      category: s?.category || '',
      open: units > 0.001,
      units,
      value,
      invested: s?.invested ?? null,
      opening: openingInfo,
      buys,
      sells,
      count: txs.length,
      first: txs[0]?.date || null,
      last: txs.at(-1)?.date || null,
      xirr: rate,
      fdValue: fd,
      vsFd: fd !== null ? (units > 0.001 ? value : 0) - fd : null,
      sinceReportStart: !!openingInfo,
    });
  }

  // Money in and out by month (reversals net off the purchase they cancel).
  const byMonth = new Map();
  for (const t of tx.txs) {
    const k = t.date.slice(0, 7);
    const e = byMonth.get(k) || { month: k, buy: 0, sell: 0 };
    if (t.kind === 'sell') e.sell += -t.amount; else e.buy += t.amount;
    byMonth.set(k, e);
  }
  const months = [];
  if (byMonth.size) {
    const keys = [...byMonth.keys()].sort();
    for (let d = new Date(keys[0] + '-01T00:00:00Z'); iso(d).slice(0, 7) <= keys.at(-1); d.setUTCMonth(d.getUTCMonth() + 1)) {
      const k = iso(d).slice(0, 7);
      months.push(byMonth.get(k) || { month: k, buy: 0, sell: 0 });
    }
  }

  const open = funds.filter((f) => f.open);
  const totals = {
    value: open.reduce((a, f) => a + f.value, 0),
    invested: open.reduce((a, f) => a + (f.invested || 0), 0),
    buys: funds.reduce((a, f) => a + f.buys, 0),
    sells: funds.reduce((a, f) => a + f.sells, 0),
    opening: funds.reduce((a, f) => a + (f.opening?.value || 0), 0),
    xirr: xirr(allFlows),
    fdValue: allFd.length ? allFd.reduce((a, v) => a + v.fd, 0) : null,
    // Gain over the FD across every fund with a complete history (closed funds included).
    vsFd: allFd.length ? allFd.reduce((a, v) => a + v.value - v.fd, 0) : null,
    openCount: open.length,
    closedCount: funds.length - open.length,
    complete: funds.every((f) => f.xirr !== null || !f.open),
  };

  return {
    fromDate: tx.fromDate,
    toDate: tx.toDate,
    count: tx.txs.length,
    funds: funds.sort((a, b) => b.value - a.value),
    months,
    totals,
    recent: [...tx.txs].reverse().slice(0, 80).map((t) => ({
      date: t.date,
      fund: funds.find((f) => f.scheme === t.scheme)?.short || t.scheme,
      kind: t.kind,
      desc: t.desc,
      nav: t.nav,
      units: t.units,
      amount: t.amount,
    })),
    warnings,
  };
}
