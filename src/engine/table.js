// Tabellen: automatisches Tabellenlayout mit colspan/rowspan.
import { shiftContent } from './layout.js';
import { Box } from './boxes.js';

const GROUPS = new Set(['table-row-group', 'table-header-group', 'table-footer-group']);

/** Struktur einmalig einsammeln: Zeilen, Zellen, Spaltenzahl. */
function grid(box) {
  if (box._grid) return box._grid;
  const caps = [], groups = [];
  let loose = null; // Zeilen ohne Gruppe
  const cellsOf = r => r.children.filter(c => !c.out);
  const takeRow = (g, r) => g.rows.push({ box: r, cells: cellsOf(r) });
  let anon = null;
  for (const c of [...box.children]) {
    if (c.out) continue;
    const d = c.style.display;
    if (d === 'table-column' || d === 'table-column-group') continue;
    if (d === 'table-caption') { caps.push(c); continue; }
    if (GROUPS.has(d)) {
      const g = { box: c, rows: [], head: d === 'table-header-group' ? 0 : d === 'table-footer-group' ? 2 : 1 };
      for (const r of c.children) if (!r.out && r.style.display === 'table-row') takeRow(g, r);
      groups.push(g); loose = anon = null;
      continue;
    }
    if (!loose) { loose = { box: null, rows: [], head: 1 }; groups.push(loose); }
    if (d === 'table-row') { takeRow(loose, c); anon = null; continue; }
    if (!anon) { // Zellen direkt in der Tabelle -> anonyme Zeile
      const st = Object.create(Object.getPrototypeOf(c.style));
      st.display = 'table-row';
      anon = new Box(null, st, 'flow');
      anon.parent = box;
      anon.cells = [];
      box.children.splice(box.children.indexOf(c), 1, anon);
      loose.rows.push({ box: anon, cells: anon.children });
    } else box.children.splice(box.children.indexOf(c), 1);
    c.parent = anon;
    anon.children.push(c);
  }
  groups.sort((a, b) => a.head - b.head);
  const rows = groups.flatMap(g => g.rows);
  const busy = [];
  let cols = 0;
  const cells = [];
  rows.forEach((r, y) => {
    let x = 0;
    for (const c of r.cells) {
      c.item = true;
      while (busy[x] > y) x++;
      const cs = Math.min(1000, Math.max(1, parseInt(c.node?.get('colspan')) || 1));
      let rs = parseInt(c.node?.get('rowspan') ?? '1');
      if (Number.isNaN(rs)) rs = 1;
      rs = Math.min(rs || rows.length, rows.length - y);
      for (let i = 0; i < cs; i++) busy[x + i] = y + rs;
      cells.push({ c, x, y, cs, rs });
      x += cs;
      cols = Math.max(cols, x);
    }
  });
  return box._grid = { caps, groups, rows, cells, cols };
}

function spacing(L, box, g) {
  if (box.style['border-collapse'] !== 'collapse') return typeof box.style['border-spacing'] === 'number' ? box.style['border-spacing'] : 0;
  // Zusammengefallene Rahmen: Nachbarzellen überlappen um eine Rahmenbreite.
  let b = 0;
  for (const { c } of g.cells) b = Math.max(b, c.style['border-left-width'], c.style['border-right-width'], c.style['border-top-width'], c.style['border-bottom-width']);
  return -b;
}

function columns(L, g, sp) {
  const col = Array.from({ length: g.cols }, () => ({ min: 0, max: 0, px: null, pct: null }));
  for (const k of [...g.cells].sort((a, b) => a.cs - b.cs)) {
    const i = L.intrinsic(k.c), w = k.c.style.width;
    const own = col.slice(k.x, k.x + k.cs);
    if (k.cs === 1) {
      const c = own[0];
      c.min = Math.max(c.min, typeof w === 'number' ? Math.max(i.min, L.hEdge(k.c)) : i.min);
      c.max = Math.max(c.max, i.max, c.min);
      if (typeof w === 'number') c.px = Math.max(c.px ?? 0, i.max);
      else if (w?.pct) c.pct = Math.max(c.pct ?? 0, w.pct);
    } else {
      const g2 = sp * (k.cs - 1);
      for (const f of ['min', 'max']) {
        const lack = i[f] - g2 - own.reduce((a, c) => a + c[f], 0);
        if (lack <= 0) continue;
        const soft = own.filter(c => c.px === null && c.pct === null);
        const t = soft.length ? soft : own;
        const sum = t.reduce((a, c) => a + c.max, 0);
        for (const c of t) c[f] += sum ? lack * c.max / sum : lack / t.length;
      }
      for (const c of own) c.max = Math.max(c.max, c.min);
    }
  }
  return col;
}

export function tableIntrinsic(L, box) {
  const g = grid(box), sp = spacing(L, box, g);
  const col = columns(L, g, sp);
  const gaps = g.cols ? (sp > 0 ? sp * (g.cols + 1) : sp * (g.cols - 1)) : 0;
  let min = col.reduce((a, c) => a + c.min, 0) + gaps, max = col.reduce((a, c) => a + Math.max(c.min, c.px ?? c.max), 0) + gaps;
  for (const c of col) if (c.pct && c.pct < 100) max = Math.max(max, Math.min(c.max / c.pct * 100, 1e4));
  for (const c of g.caps) min = Math.max(min, L.outer(c).min);
  return { min, max: Math.max(min, max) };
}

function widths(col, avail) {
  const w = col.map(c => c.min);
  let left = avail - w.reduce((a, b) => a + b, 0);
  const raise = (sel, target) => {
    const want = col.map((c, i) => sel(c) ? Math.max(0, target(c) - w[i]) : 0);
    const sum = want.reduce((a, b) => a + b, 0);
    if (sum <= 0 || left <= 0) return;
    const k = Math.min(1, left / sum);
    want.forEach((v, i) => { w[i] += v * k; });
    left -= sum * k;
  };
  raise(c => c.pct !== null, c => c.pct * avail / 100);
  raise(c => c.px !== null && c.pct === null, c => c.px);
  raise(c => c.px === null && c.pct === null, c => c.max);
  if (left > 0.01) {
    let t = col.map((c, i) => i).filter(i => col[i].px === null && col[i].pct === null);
    if (!t.length) t = col.map((_, i) => i).filter(i => col[i].pct !== null);
    if (!t.length) t = col.map((_, i) => i);
    const sum = t.reduce((a, i) => a + w[i], 0);
    for (const i of t) w[i] += sum ? left * w[i] / sum : left / t.length;
  }
  return w;
}

export function layoutTable(L, box, cw, ch, x0, y0) {
  const g = grid(box), sp = spacing(L, box, g);
  let y = y0;
  for (const c of g.caps) {
    L.layout(c, cw, {});
    c.x = x0 + c.m[3]; c.y = y + c.m[0];
    y += c.h + c.m[0] + c.m[2];
  }
  if (!g.rows.length) return y - y0;
  const out = Math.max(0, sp), n = g.cols;
  const w = widths(columns(L, g, sp), cw - 2 * out - sp * (n - 1));
  const X = [];
  let x = out;
  for (let i = 0; i < n; i++) { X.push(x); x += w[i] + sp; }

  const H = g.rows.map(r => { const h = r.box.style.height; return typeof h === 'number' ? h : 0; });
  for (const k of g.cells) {
    k.w = X[k.x + k.cs - 1] + w[k.x + k.cs - 1] - X[k.x];
    L.layout(k.c, k.w, { w: k.w, cbH: null });
    k.h = k.c.h;
    if (k.rs === 1) H[k.y] = Math.max(H[k.y], k.h);
  }
  for (const k of g.cells) if (k.rs > 1) {
    const have = H.slice(k.y, k.y + k.rs).reduce((a, b) => a + b, 0) + sp * (k.rs - 1);
    if (k.h > have) H[k.y + k.rs - 1] += k.h - have;
  }
  if (ch !== null) {
    const used = H.reduce((a, b) => a + b, 0) + sp * (H.length - 1) + 2 * out + (y - y0);
    if (used < ch) { const add = (ch - used) / H.length; for (let i = 0; i < H.length; i++) H[i] += add; }
  }

  y += out;
  const Y = [];
  let i = 0;
  for (const gr of g.groups) {
    const top = y;
    for (const r of gr.rows) {
      Y[i] = y;
      const b = r.box;
      b.w = cw - 2 * out; b.h = H[i];
      b.x = gr.box ? 0 : x0 + out;
      b.y = gr.box ? y - top : y;
      y += H[i] + sp;
      i++;
    }
    if (gr.box) { gr.box.x = x0 + out; gr.box.y = top; gr.box.w = cw - 2 * out; gr.box.h = Math.max(0, y - sp - top); }
  }
  Y.push(y);
  for (const k of g.cells) {
    const c = k.c, full = Y[k.y + k.rs] - sp - Y[k.y];
    c.x = X[k.x] - out;
    c.y = 0;
    const content = (c.contentH ?? 0) + L.vEdge(c);
    if (Math.abs(full - c.h) > 0.01) c.h = full;
    const v = c.style['vertical-align'];
    const free = full - content;
    if (free > 0) shiftContent(c, v === 'middle' ? free / 2 : v === 'bottom' ? free : 0);
  }
  return y - sp + out - y0;
}
