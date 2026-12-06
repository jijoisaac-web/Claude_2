// Minimal .xlsx reader: enough for a CAS report (cell values only, no styles or formulas).
// Uses the platform's DecompressionStream, so no third-party library is loaded.

const td = new TextDecoder();

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Zip entries {name -> Uint8Array}, read via the central directory. */
async function unzip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not an .xlsx file (no zip directory found).');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = {};
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged .xlsx file.');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nameLen));
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    const data = u8.subarray(start, start + csize);
    if (name.endsWith('.xml') || name.endsWith('.rels')) {
      if (method === 0) out[name] = data;
      else if (method === 8) out[name] = await inflateRaw(data);
      else throw new Error(`Unsupported compression in ${name}.`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const decode = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&amp;/g, '&');
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1])).join('');
const colIndex = (ref) => {
  const letters = ref.match(/^[A-Z]+/)[0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** ArrayBuffer of an .xlsx -> { sheetName: rows (arrays of strings) }. */
export async function readXlsx(buf) {
  const files = await unzip(buf);
  const text = (name) => (files[name] ? td.decode(files[name]) : '');
  const shared = [...text('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const rels = {};
  for (const m of text('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)) {
    const id = m[0].match(/Id="([^"]+)"/)?.[1];
    const target = m[0].match(/Target="([^"]+)"/)?.[1];
    if (id && target) rels[id] = target.replace(/^\/?(xl\/)?/, 'xl/');
  }
  const sheets = {};
  for (const m of text('xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)) {
    const name = decode(m[0].match(/name="([^"]*)"/)?.[1] || '');
    const rid = m[0].match(/r:id="([^"]+)"/)?.[1];
    const xml = text(rels[rid] || '');
    const rows = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const body = c[2] || '';
        const ref = attrs.match(/r="([A-Z]+)\d+"/)?.[1];
        const type = attrs.match(/t="([^"]+)"/)?.[1];
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val = '';
        if (type === 's') val = shared[+v] ?? '';
        else if (type === 'inlineStr') val = texts(body);
        else if (v !== undefined) val = decode(v);
        const i = ref ? colIndex(ref) : row.length;
        while (row.length < i) row.push('');
        row[i] = val;
      }
      rows.push(row);
    }
    sheets[name] = rows;
  }
  return sheets;
}

/**
 * Keeps only what the dashboard needs from a CAS report: the From/To dates and each table
 * from its header row down. The name, PAN, mobile and email block never leaves the browser.
 */
export function casPayload(sheets) {
  const pick = (re) => Object.entries(sheets).find(([n]) => re.test(n))?.[1];
  const trim = (rows) => {
    if (!rows) return [];
    const dates = rows.slice(0, 12).filter((r) => /^(from|to) date/i.test(String(r[0] || '').trim()));
    const hi = rows.findIndex((r) => /^scheme name/i.test(String(r[0] || '').trim()));
    return hi < 0 ? [] : [...dates, ...rows.slice(hi)];
  };
  const summary = trim(pick(/portfolio/i));
  const tx = trim(pick(/transaction/i));
  if (!tx.length) throw new Error('No "Transaction Details" table found. Is this the CAS detailed report (.xlsx)?');
  // Folio numbers aren't needed either.
  const folio = summary.length ? summary.find((r) => /^scheme name/i.test(r[0]))?.findIndex((h) => /folio/i.test(h)) : -1;
  return { summary: summary.map((r) => r.map((v, i) => (i === folio ? '' : v))), tx };
}
