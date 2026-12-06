import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readXlsx, casPayload } from '../public/xlsx.js';

// Builds a minimal uncompressed (stored) zip so the test needs no fixtures on disk.
function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = enc.encode(name);
    const d = enc.encode(text);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint32(18, d.length, true);
    local.setUint32(22, d.length, true);
    local.setUint16(26, n.length, true);
    parts.push(new Uint8Array(local.buffer), n, d);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint32(20, d.length, true);
    c.setUint32(24, d.length, true);
    c.setUint16(28, n.length, true);
    c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), n);
    offset += 30 + n.length + d.length;
  }
  const cdSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let p = 0;
  for (const a of all) { out.set(a, p); p += a.length; }
  return out.buffer;
}

const sheet = (rows) => `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;

test('readXlsx + casPayload: reads shared/inline strings and drops the personal block and folio', async () => {
  const shared = ['Name', 'Test Person', 'PAN', 'XXXXX0000X', 'From Date', '01-Jan-2024', 'Scheme Name', 'Folio No.', 'Units', 'Acme Fund &amp; Co', 'Transaction Description', 'Date', 'Amount'];
  const s = (i) => `<c r="REF" t="s"><v>${i}</v></c>`;
  const row = (r, cells) => `<row r="${r}">${cells.map((c, i) => c.replace('REF', String.fromCharCode(65 + i) + r)).join('')}</row>`;
  const buf = zip({
    'xl/workbook.xml': '<workbook><sheets><sheet name="Portfolio Details" sheetId="1" r:id="rId1"/><sheet name="Transaction Details" sheetId="2" r:id="rId2"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
    'xl/sharedStrings.xml': `<sst>${shared.map((t) => `<si><t>${t}</t></si>`).join('')}</sst>`,
    'xl/worksheets/sheet1.xml': sheet([
      row(1, [s(0), s(1)]), row(2, [s(2), s(3)]), row(3, [s(4), s(5)]),
      row(5, [s(6), s(7), s(8)]),
      row(6, [s(9), '<c r="REF" t="inlineStr"><is><t>123456</t></is></c>', '<c r="REF"><v>10.5</v></c>']),
    ]),
    'xl/worksheets/sheet2.xml': sheet([
      row(1, [s(0), s(1)]), row(2, [s(4), s(5)]),
      row(4, [s(6), s(10), s(11), s(8), s(12)]),
      row(5, [s(9), '<c r="REF" t="inlineStr"><is><t>Purchase</t></is></c>', '<c r="REF" t="inlineStr"><is><t>01-FEB-2024</t></is></c>', '<c r="REF"><v>10.5</v></c>', '<c r="REF"><v>1000</v></c>']),
    ]),
  });
  const sheets = await readXlsx(buf);
  assert.deepEqual(Object.keys(sheets), ['Portfolio Details', 'Transaction Details']);
  assert.equal(sheets['Portfolio Details'][4][0], 'Acme Fund & Co');
  const p = casPayload(sheets);
  const json = JSON.stringify(p);
  assert.ok(!json.includes('XXXXX0000X') && !json.includes('Test Person'), 'personal block removed');
  assert.ok(!json.includes('123456'), 'folio removed');
  assert.deepEqual(p.tx[0], ['From Date', '01-Jan-2024']);
  assert.equal(p.tx.at(-1)[2], '01-FEB-2024');
  await assert.rejects(readXlsx(new ArrayBuffer(40)), /Not an \.xlsx/);
});
