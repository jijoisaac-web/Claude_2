import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRss, headlineTone, cleanCompany, parseQuarters, resultsView } from '../src/stocks.js';

const item = (title, source, date) => `<item><title>${title} - ${source}</title><link>https://news.google.com/rss/articles/x?oc=5</link><pubDate>${date}</pubDate><source url="https://x">${source}</source></item>`;

test('parseRss strips sources, filters noise and off-topic headlines, sorts newest first', () => {
  const xml = `<rss><channel>${[
    item('Acme Corp profit jumps 20%', 'Mint', 'Tue, 01 Dec 2026 08:00:00 GMT'),
    item('Acme Corp share price - live NSE chart', 'Upstox', 'Wed, 02 Dec 2026 08:00:00 GMT'),
    item('Market wrap: Sensex ends flat', 'ET', 'Thu, 03 Dec 2026 08:00:00 GMT'),
    item('Acme Corp falls on weak guidance', 'CNBC', 'Fri, 04 Dec 2026 08:00:00 GMT'),
    item('Acme Corp profit jumps 20%', 'Other', 'Tue, 01 Dec 2026 09:00:00 GMT'),
    item('Acme &amp; partners sign deal', 'BS', 'Mon, 30 Nov 2026 08:00:00 GMT'),
  ].join('')}</channel></rss>`;
  const n = parseRss(xml, 10, 'Acme', 'ACME', { now: Date.UTC(2026, 11, 5) });
  assert.deepEqual(n.map((x) => x.title), ['Acme Corp falls on weak guidance', 'Acme Corp profit jumps 20%', 'Acme & partners sign deal']);
  assert.equal(n[0].source, 'CNBC');
  assert.equal(n[0].tone, 'down');
  assert.equal(n[1].tone, 'up');
  assert.ok(n[0].link.startsWith('https://'));
});

test('parseRss reads Bing News items: real article link, News:Source, drops old items', () => {
  const bing = (title, url, date) => `<item><title>${title}</title><link>http://www.bing.com/news/apiclick.aspx?ref=FexRss&amp;url=${encodeURIComponent(url)}&amp;c=1</link><pubDate>${date}</pubDate><News:Source>Mint</News:Source></item>`;
  const xml = `<rss><channel>${bing('Dell Technologies shares jump', 'https://example.com/a', 'Fri, 04 Dec 2026 09:55:00 GMT')}${bing('Dell Technologies old news', 'https://example.com/b', 'Fri, 01 Aug 2026 09:55:00 GMT')}</channel></rss>`;
  const n = parseRss(xml, 10, 'Dell Technologies', 'DELL', { now: Date.UTC(2026, 11, 6) });
  assert.equal(n.length, 1);
  assert.equal(n[0].link, 'https://example.com/a');
  assert.equal(n[0].source, 'Mint');
});

test('headlineTone and cleanCompany', () => {
  assert.equal(headlineTone('Profit beats estimates'), 'up');
  assert.equal(headlineTone('Shares fall after downgrade'), 'down');
  assert.equal(headlineTone('Beats estimates but shares fall'), null);
  assert.equal(cleanCompany('HDFC Bank Limited'), 'HDFC Bank');
  assert.equal(cleanCompany('Dell Technologies Inc.'), 'Dell Technologies');
});

const ts = (rows) => ({ timeseries: { result: [
  { meta: { type: ['quarterlyTotalRevenue'] }, quarterlyTotalRevenue: rows.map(([d, r]) => ({ asOfDate: d, reportedValue: { raw: r } })) },
  { meta: { type: ['quarterlyNetIncome'] }, quarterlyNetIncome: rows.map(([d, , n]) => (n === undefined ? null : { asOfDate: d, reportedValue: { raw: n } })) },
] } });
const NOW = Date.parse('2026-12-06T00:00:00Z');

test('resultsView: strengthening company', () => {
  const q = parseQuarters(ts([['2025-09-30', 100, 10], ['2025-12-31', 110, 12], ['2026-03-31', 120, 14], ['2026-06-30', 130, 16], ['2026-09-30', 140, 20]]));
  assert.equal(q.length, 5);
  const v = resultsView(q, NOW);
  assert.equal(v.label, 'Strengthening');
  assert.equal(v.quarters.length, 4);
  assert.ok(Math.abs(v.revYoY - 0.4) < 1e-9);
  assert.match(v.reasons.join(' '), /Revenue \+40% vs the same quarter last year/);
});

test('resultsView: weakening, stale and empty', () => {
  const weak = resultsView(parseQuarters(ts([['2025-09-30', 140, 20], ['2025-12-31', 130, 10], ['2026-03-31', 120, -2], ['2026-06-30', 110, -5], ['2026-09-30', 100, 1]])), NOW);
  assert.equal(weak.label, 'Weakening');
  assert.match(weak.reasons.join(' '), /loss in 2 of the last 4/);
  assert.equal(resultsView(parseQuarters(ts([['2025-03-31', 100, 10], ['2025-06-30', 110, 11]])), NOW).status, 'stale');
  assert.equal(resultsView([], NOW).status, 'none');
});
