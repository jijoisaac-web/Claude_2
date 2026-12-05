// Tiny dependency-free SVG charts: line (with crosshair), horizontal bars (incl. diverging),
// segmented part-to-whole bar, and columns. All colours come from CSS variables.

const NS = 'http://www.w3.org/2000/svg';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function svgEl(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

function setup(el, height) {
  el.innerHTML = '';
  const width = Math.max(el.clientWidth || 600, 280);
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, width, height, role: 'img' }, el);
  const tip = document.createElement('div');
  tip.className = 'tooltip';
  el.appendChild(tip);
  const show = (html, x, y) => {
    tip.innerHTML = html;
    tip.style.display = 'block';
    const tw = tip.offsetWidth;
    const left = Math.min(Math.max(x + 12, 0), width - tw);
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(y - 44, 0)}px`;
  };
  const hide = () => (tip.style.display = 'none');
  return { svg, width, height, show, hide };
}

function niceTicks(min, max, count = 4) {
  if (min === max) { min -= 1; max += 1; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) || step0;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}

const shortDate = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });

/** Line chart with crosshair tooltip. data: [{date, value}]. refLine: {value, label} draws a dashed target line. */
export function lineChart(el, data, { format, label = 'Value', refLine } = {}) {
  if (!data.length) { el.innerHTML = '<div class="empty">No data</div>'; return; }
  const { svg, width, height, show, hide } = setup(el, 260);
  const m = { l: 64, r: 72, t: 12, b: 28 };
  const iw = width - m.l - m.r;
  const ih = height - m.t - m.b;
  const vals = data.map((d) => d.value);
  const domain = refLine ? [...vals, refLine.value] : vals;
  const { lo, hi, ticks } = niceTicks(Math.min(...domain), Math.max(...domain));
  const x = (i) => m.l + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v) => m.t + ih - ((v - lo) / (hi - lo)) * ih;

  const g = svgEl('g', { class: 'grid' }, svg);
  for (const t of ticks) {
    svgEl('line', { x1: m.l, x2: m.l + iw, y1: y(t), y2: y(t) }, g);
    svgEl('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end' }, svg).textContent = format(t, true);
  }
  svgEl('line', { class: 'baseline', x1: m.l, x2: m.l + iw, y1: m.t + ih, y2: m.t + ih }, svg);
  const nx = Math.min(5, data.length);
  for (let k = 0; k < nx; k++) {
    const i = Math.round((k / Math.max(nx - 1, 1)) * (data.length - 1));
    svgEl('text', { x: x(i), y: height - 8, 'text-anchor': k === 0 ? 'start' : k === nx - 1 ? 'end' : 'middle' }, svg).textContent = shortDate(data[i].date);
  }

  if (refLine) {
    svgEl('line', { x1: m.l, x2: m.l + iw, y1: y(refLine.value), y2: y(refLine.value), stroke: 'var(--text-secondary)', 'stroke-width': 1, 'stroke-dasharray': '4 4' }, svg);
    svgEl('text', { x: m.l + 4, y: y(refLine.value) - 6, class: 'label-strong' }, svg).textContent = refLine.label;
  }
  const d = data.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  svgEl('path', { d, fill: 'none', stroke: 'var(--s1)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);

  // Direct label on the endpoint only
  const last = data.length - 1;
  svgEl('circle', { cx: x(last), cy: y(vals[last]), r: 4, fill: 'var(--s1)', stroke: 'var(--surface-1)', 'stroke-width': 2 }, svg);
  svgEl('text', { x: x(last) + 8, y: y(vals[last]) + 4, class: 'label-strong' }, svg).textContent = format(vals[last], true);

  const cross = svgEl('line', { class: 'crosshair', y1: m.t, y2: m.t + ih, visibility: 'hidden' }, svg);
  const dot = svgEl('circle', { r: 4, fill: 'var(--s1)', stroke: 'var(--surface-1)', 'stroke-width': 2, visibility: 'hidden' }, svg);
  const hit = svgEl('rect', { x: m.l, y: m.t, width: iw, height: ih, fill: 'transparent' }, svg);
  const move = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * width;
    const i = Math.max(0, Math.min(data.length - 1, Math.round(((px - m.l) / iw) * (data.length - 1))));
    const cx = x(i), cy = y(data[i].value);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.setAttribute('visibility', 'visible');
    show(`<div class="t-title">${esc(shortDate(data[i].date))}</div><div>${esc(label)}: <span class="t-value">${esc(format(data[i].value))}</span></div>`, (cx / width) * r.width, (cy / height) * r.height);
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hide(); });
}

/** Horizontal bars. items: [{label, value, tip?}]. diverging=true colours by sign around a zero baseline. */
export function hBars(el, items, { format, diverging = false, color = 'var(--s1)', labelWidth = 130, onClick, refLine } = {}) {
  if (!items.length) { el.innerHTML = '<div class="empty">No data</div>'; return; }
  const rowH = 26;
  const top = refLine ? 18 : 0; // room for the reference-line label
  const { svg, width, show, hide } = setup(el, top + items.length * rowH + 8);
  const valueW = 78;
  const x0 = labelWidth, x1 = width - valueW;
  const vals = items.map((i) => i.value);
  const refVals = refLine ? [refLine.value] : [];
  const min = Math.min(0, ...vals, ...refVals), max = Math.max(0, ...vals, ...refVals);
  const span = max - min || 1;
  const sx = (v) => x0 + ((v - min) / span) * (x1 - x0);
  const zero = sx(0);
  svgEl('line', { class: 'baseline', x1: zero, x2: zero, y1: top, y2: top + items.length * rowH }, svg);
  if (refLine) {
    const rx = sx(refLine.value);
    svgEl('line', { x1: rx, x2: rx, y1: top - 4, y2: top + items.length * rowH, stroke: 'var(--text-secondary)', 'stroke-width': 1 }, svg);
    svgEl('text', { x: rx, y: 11, 'text-anchor': 'middle', class: 'label-strong' }, svg).textContent = refLine.label;
  }

  items.forEach((it, idx) => {
    const yMid = top + idx * rowH + rowH / 2;
    const lbl = svgEl('text', { x: 0, y: yMid + 4 }, svg);
    const maxChars = Math.floor((labelWidth - 8) / 6.2);
    lbl.textContent = it.label.length > maxChars ? it.label.slice(0, maxChars - 1) + '…' : it.label;
    const a = sx(Math.min(0, it.value)), b = sx(Math.max(0, it.value));
    const fill = diverging ? (it.value >= 0 ? 'var(--div-pos)' : 'var(--div-neg)') : it.color || color;
    const w = Math.max(b - a, 1);
    svgEl('rect', { x: a, y: yMid - 6, width: w, height: 12, rx: Math.min(3, w / 2), fill }, svg);
    const vx = it.value >= 0 ? b + 6 : a - 6;
    const anchor = it.value >= 0 ? 'start' : 'end';
    const t = svgEl('text', { x: vx, y: yMid + 4, 'text-anchor': anchor }, svg);
    t.textContent = format(it.value, true);
    // Keep negative labels from colliding with the category label column
    if (it.value < 0 && vx - 60 < x0) { t.setAttribute('x', b + 6); t.setAttribute('text-anchor', 'start'); }
    const hit = svgEl('rect', { x: 0, y: top + idx * rowH, width, height: rowH, fill: 'transparent', style: onClick ? 'cursor:pointer' : '' }, svg);
    if (onClick) hit.addEventListener('click', () => onClick(it));
    hit.addEventListener('pointermove', (ev) => {
      const r = el.getBoundingClientRect();
      show(it.tip || `<div class="t-title">${esc(it.label)}</div><div class="t-value">${esc(format(it.value))}</div>`, ev.clientX - r.left, ev.clientY - r.top);
    });
    hit.addEventListener('pointerleave', hide);
  });
}

/** Single segmented part-to-whole bar. items: [{label, value, color}] */
export function segBar(el, items, { format } = {}) {
  const total = items.reduce((a, i) => a + i.value, 0);
  if (!total) { el.innerHTML = '<div class="empty">No data</div>'; return; }
  const H = 40;
  const { svg, width, show, hide } = setup(el, H);
  const gap = 2;
  let x = 0;
  const usable = width - gap * (items.length - 1);
  items.forEach((it, idx) => {
    const w = Math.max((it.value / total) * usable, 1);
    const first = idx === 0, last = idx === items.length - 1;
    const r = 4;
    // Rounded outer ends only
    const path = `M${x + (first ? r : 0)},0 H${x + w - (last ? r : 0)} ${last ? `Q${x + w},0 ${x + w},${r} V${H - r} Q${x + w},${H} ${x + w - r},${H}` : `V${H}`} H${x + (first ? r : 0)} ${first ? `Q${x},${H} ${x},${H - r} V${r} Q${x},0 ${x + r},0` : `V0`} Z`;
    const seg = svgEl('path', { d: path, fill: it.color }, svg);
    const share = it.value / total;
    if (w > 44) {
      const t = svgEl('text', { x: x + 8, y: H / 2 + 4, style: `fill:${it.ink || '#fff'};font-weight:600` }, svg);
      t.textContent = `${Math.round(share * 100)}%`;
    }
    seg.addEventListener('pointermove', (ev) => {
      const rr = el.getBoundingClientRect();
      show(`<div class="t-title">${esc(it.label)}</div><div class="t-value">${esc(format(it.value))} · ${(share * 100).toFixed(1)}%</div>`, ev.clientX - rr.left, ev.clientY - rr.top);
    });
    seg.addEventListener('pointerleave', hide);
    x += w + gap;
  });
}

/** Vertical columns. items: [{label, value, active?, tip?}] */
export function columns(el, items, { format, onClick } = {}) {
  if (!items.length) { el.innerHTML = '<div class="empty">No data</div>'; return; }
  const { svg, width, height, show, hide } = setup(el, 220);
  const m = { l: 56, r: 8, t: 12, b: 24 };
  const iw = width - m.l - m.r, ih = height - m.t - m.b;
  const { hi, ticks } = niceTicks(0, Math.max(...items.map((i) => i.value), 1));
  const y = (v) => m.t + ih - (v / hi) * ih;
  const g = svgEl('g', { class: 'grid' }, svg);
  for (const t of ticks) {
    svgEl('line', { x1: m.l, x2: m.l + iw, y1: y(t), y2: y(t) }, g);
    svgEl('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end' }, svg).textContent = format(t, true);
  }
  svgEl('line', { class: 'baseline', x1: m.l, x2: m.l + iw, y1: m.t + ih, y2: m.t + ih }, svg);
  const slot = iw / items.length;
  const bw = Math.min(28, slot - 4);
  const anyActive = items.some((i) => i.active);
  const activeIdx = items.findIndex((i) => i.active);
  const labelEvery = Math.max(1, Math.ceil(48 / slot)); // ~48px per "Oct 26" label
  items.forEach((it, i) => {
    const cx = m.l + slot * i + slot / 2;
    const top = y(it.value);
    const h = m.t + ih - top;
    const r = Math.min(4, h / 2, bw / 2);
    const xL = cx - bw / 2;
    const d = h > 0 ? `M${xL},${m.t + ih} V${top + r} Q${xL},${top} ${xL + r},${top} H${xL + bw - r} Q${xL + bw},${top} ${xL + bw},${top + r} V${m.t + ih} Z` : '';
    svgEl('path', { d, fill: 'var(--s1)', opacity: anyActive && !it.active ? 0.35 : 1 }, svg);
    // Always label the selected column; skip regular labels that would collide with it.
    if (it.active || (i % labelEvery === 0 && (activeIdx < 0 || Math.abs(i - activeIdx) >= labelEvery))) {
      svgEl('text', { x: cx, y: height - 6, 'text-anchor': 'middle', class: it.active ? 'label-strong' : '' }, svg).textContent = it.label;
    }
    const hit = svgEl('rect', { x: m.l + slot * i, y: m.t, width: slot, height: ih, fill: 'transparent', style: onClick ? 'cursor:pointer' : '' }, svg);
    hit.addEventListener('pointermove', (ev) => {
      const rr = el.getBoundingClientRect();
      show(it.tip || `<div class="t-title">${esc(it.label)}</div><div class="t-value">${esc(format(it.value))}</div>`, ev.clientX - rr.left, ev.clientY - rr.top);
    });
    hit.addEventListener('pointerleave', hide);
    if (onClick) hit.addEventListener('click', () => onClick(it));
  });
}

export { esc };
