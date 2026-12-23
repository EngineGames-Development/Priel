// CSS Grid: explizite Spuren, fr, minmax, repeat, Bereiche, automatische Platzierung.
import { parseLength, computeLength, resolve, words } from './css/values.js';
import { alignValue, distribute } from './flex.js';

const CTX = { em: 16, rem: 16, vw: 0, vh: 0 };

function parseTrack(t) {
  if (t === 'auto') return { min: 'auto', max: 'auto' };
  if (t === 'min-content' || t === 'max-content') return { min: t, max: t };
  let m = /^minmax\(\s*([^]+?)\s*,\s*([^]+?)\s*\)$/.exec(t);
  if (m) return { min: parseTrack(m[1]).min, max: parseTrack(m[2]).max };
  if (/^fit-content/.test(t)) return { min: 'auto', max: 'auto' };
  m = /^([\d.]+)fr$/.exec(t);
  if (m) return { min: 'auto', max: { fr: +m[1] } };
  const a = parseLength(t);
  if (!a) return { min: 'auto', max: 'auto' };
  const v = computeLength(a, CTX);
  return { min: v, max: v };
}

function parseTracks(str, avail, gap) {
  const tracks = [], names = new Map();
  if (str === 'none' || str === 'subgrid') return { tracks, names };
  for (const w of words(str)) {
    if (w[0] === '[') { for (const n of w.slice(1, -1).toLowerCase().trim().split(/\s+/)) if (!names.has(n)) names.set(n, tracks.length + 1); continue; }
    const m = /^repeat\(\s*([\w-]+)\s*,\s*([^]+)\)$/.exec(w);
    if (!m) { tracks.push(parseTrack(w)); continue; }
    const inner = words(m[2]).filter(x => x[0] !== '[').map(parseTrack);
    let n = parseInt(m[1]);
    if (Number.isNaN(n)) {
      const size = inner.reduce((a, t) => a + resolve(typeof t.min === 'string' ? t.max : t.min, avail, 0), 0) + gap * inner.length;
      n = avail && size > 0 ? Math.max(1, Math.floor((avail + gap + 0.01) / size)) : 1;
      if (m[1] === 'auto-fit') for (const t of inner) t.fit = true;
    }
    for (let i = 0; i < Math.min(n, 500); i++) tracks.push(...inner.map(t => ({ ...t })));
  }
  return { tracks, names };
}

function parseAreas(str) {
  str = str.toLowerCase(); // grid-area wird ebenfalls kleingeschrieben abgelegt
  const areas = new Map();
  let cols = 0, rows = 0;
  for (const m of str.matchAll(/"([^"]*)"|'([^']*)'/g)) {
    rows++;
    (m[1] ?? m[2]).trim().split(/\s+/).forEach((n, c) => {
      cols = Math.max(cols, c + 1);
      if (/^\.+$/.test(n)) return;
      const a = areas.get(n);
      if (!a) areas.set(n, { r0: rows, r1: rows + 1, c0: c + 1, c1: c + 2 });
      else { a.r1 = Math.max(a.r1, rows + 1); a.c1 = Math.max(a.c1, c + 2); }
    });
  }
  return { areas, cols, rows };
}

/** Linien einer Achse -> {start (1-basiert oder null), span}. */
function lines(s, axis, count, names, areas) {
  const k = axis === 'column' ? ['c0', 'c1'] : ['r0', 'r1'];
  const one = (v, end) => {
    if (v === 'auto') return null;
    let m = /^span\s+(\d+)$/.exec(v);
    if (m) return { span: +m[1] };
    m = /^-?\d+$/.exec(v);
    if (m) { const n = +v; return { at: n < 0 ? Math.max(1, count + 2 + n) : n || 1 }; }
    if (areas.has(v)) return { at: areas.get(v)[k[end]] };
    if (names.has(v)) return { at: names.get(v) };
    m = /^(.+)-(start|end)$/.exec(v);
    if (m && areas.has(m[1])) return { at: areas.get(m[1])[k[m[2] === 'end' ? 1 : 0]] };
    return null;
  };
  const a = one(s[`grid-${axis}-start`], 0), b = one(s[`grid-${axis}-end`], 1);
  if (a?.at && b?.at) return { start: Math.min(a.at, b.at), span: Math.abs(b.at - a.at) || 1 };
  if (a?.at) return { start: a.at, span: b?.span || 1 };
  if (b?.at) { const sp = a?.span || 1; return { start: Math.max(1, b.at - sp), span: sp }; }
  return { start: null, span: a?.span || b?.span || 1 };
}

function setup(L, box, cw, ch) {
  const s = box.style;
  const gapC = resolve(s['column-gap'], cw ?? 0), gapR = resolve(s['row-gap'], ch ?? 0);
  const cols = parseTracks(s['grid-template-columns'], cw, gapC);
  const rows = parseTracks(s['grid-template-rows'], ch, gapR);
  const ar = parseAreas(s['grid-template-areas']);
  while (cols.tracks.length < ar.cols) cols.tracks.push(parseTrack('auto'));
  while (rows.tracks.length < ar.rows) rows.tracks.push(parseTrack('auto'));
  const flowCol = s['grid-auto-flow'].startsWith('column');
  const dense = s['grid-auto-flow'].includes('dense');

  const kids = box.children.filter(c => !c.out);
  if (kids.some(c => c.style.order)) kids.sort((a, b) => a.style.order - b.style.order);
  const items = kids.map(c => {
    const C = lines(c.style, 'column', cols.tracks.length, cols.names, ar.areas), R = lines(c.style, 'row', rows.tracks.length, rows.names, ar.areas);
    return { c, C, R };
  });
  // Platzierung: `major` ist die Achse, in der das Gitter wächst.
  const [minor, major] = flowCol ? ['R', 'C'] : ['C', 'R'];
  let limit = Math.max(1, (flowCol ? rows : cols).tracks.length);
  for (const i of items) limit = Math.max(limit, (i[minor].start || 1) + i[minor].span - 1);
  const taken = new Set();
  const free = (a, b, sa, sb) => { for (let i = a; i < a + sa; i++) for (let j = b; j < b + sb; j++) if (taken.has(i * 1000 + j)) return false; return true; };
  const take = (i, a, b) => {
    i.a = a; i.b = b;
    for (let p = a; p < a + i[major].span; p++) for (let q = b; q < b + i[minor].span; q++) taken.add(p * 1000 + q);
  };
  for (const i of items) if (i[major].start && i[minor].start) take(i, i[major].start, i[minor].start);
  for (const i of items) if (i.a === undefined && i[major].start) {
    let b = 1;
    while (!free(i[major].start, b, i[major].span, i[minor].span)) b++;
    take(i, i[major].start, b);
  }
  let pa = 1, pb = 1;
  for (const i of items) {
    if (i.a !== undefined) continue;
    if (dense) pa = pb = 1;
    if (i[minor].start) {
      if (i[minor].start < pb) pa++;
      pb = i[minor].start;
      while (!free(pa, pb, i[major].span, i[minor].span)) pa++;
    } else {
      while (pb + i[minor].span - 1 > limit || !free(pa, pb, i[major].span, i[minor].span)) { pb++; if (pb + i[minor].span - 1 > limit) { pb = 1; pa++; } }
    }
    take(i, pa, pb);
    pb += i[minor].span;
  }
  for (const i of items) { i.row = flowCol ? i.b : i.a; i.col = flowCol ? i.a : i.b; i.cs = i.C.span; i.rs = i.R.span; }
  const nc = Math.max(cols.tracks.length, ...items.map(i => i.col + i.cs - 1), 0), nr = Math.max(rows.tracks.length, ...items.map(i => i.row + i.rs - 1), 0);
  const autoC = parseTrack(words(s['grid-auto-columns'])[0] || 'auto'), autoR = parseTrack(words(s['grid-auto-rows'])[0] || 'auto');
  while (cols.tracks.length < nc) cols.tracks.push({ ...autoC });
  while (rows.tracks.length < nr) rows.tracks.push({ ...autoR });
  cols.tracks.forEach((t, k) => { if (t.fit && !items.some(i => i.col <= k + 1 && i.col + i.cs > k + 1)) t.empty = true; });
  return { items, cols: cols.tracks, rows: rows.tracks, gapC, gapR };
}

/** Spurgrößen; contrib(item) liefert {min, max} des Beitrags. */
function sizeTracks(tracks, items, avail, gap, start, span, contrib, stretch) {
  for (const t of tracks) {
    t.base = typeof t.min === 'string' ? 0 : resolve(t.min, avail, 0);
    t.limit = t.max.fr !== undefined ? Infinity : typeof t.max === 'string' ? t.base : Math.max(t.base, resolve(t.max, avail, 0));
    if (t.empty) t.base = t.limit = 0;
  }
  const isFr = t => t.max?.fr !== undefined;
  for (const i of [...items].sort((a, b) => a[span] - b[span])) {
    const own = tracks.slice(i[start] - 1, i[start] - 1 + i[span]);
    const c = contrib(i);
    const g = gap * (own.length - 1);
    const flexible = own.filter(t => typeof t.min === 'string');
    if (own.some(isFr) && own.length > 1) continue;
    const need = (t => t === 'max-content')(own[0].min) ? c.max : c.min;
    const lack = need - g - own.reduce((a, t) => a + t.base, 0);
    if (lack > 0 && flexible.length) for (const t of flexible) t.base += lack / flexible.length;
    const grow = own.filter(t => typeof t.max === 'string');
    const want = (own[0].max === 'min-content' ? c.min : c.max) - g - own.reduce((a, t) => a + Math.max(t.base, isFr(t) ? 0 : t.limit), 0);
    if (want > 0 && grow.length) for (const t of grow) t.limit = Math.max(t.limit, t.base) + want / grow.length;
    for (const t of own) t.limit = Math.max(t.limit, t.base);
  }
  const total = () => tracks.reduce((a, t) => a + t.base, 0) + gap * Math.max(0, tracks.filter(t => !t.empty).length - 1);
  const frs = tracks.filter(isFr);
  if (avail === null) {
    for (const t of tracks) t.base = isFr(t) ? t.base : t.limit === Infinity ? t.base : t.limit;
    return;
  }
  // Bis zur Wachstumsgrenze auffüllen
  for (let guard = 0; guard < 20; guard++) {
    const free = avail - total(), live = tracks.filter(t => !isFr(t) && t.limit - t.base > 0.01);
    if (free <= 0.01 || !live.length) break;
    const add = free / live.length;
    for (const t of live) t.base = Math.min(t.limit, t.base + add);
  }
  if (frs.length) {
    let live = [...frs];
    for (;;) {
      const used = tracks.filter(t => !live.includes(t)).reduce((a, t) => a + t.base, 0) + gap * (tracks.length - 1);
      const unit = Math.max(0, avail - used) / Math.max(1, live.reduce((a, t) => a + t.max.fr, 0));
      const bad = live.filter(t => t.base > unit * t.max.fr + 0.01);
      if (!bad.length) { for (const t of live) t.base = unit * t.max.fr; break; }
      live = live.filter(t => !bad.includes(t));
      if (!live.length) break;
    }
  } else if (stretch) {
    const free = avail - total(), autos = tracks.filter(t => t.max === 'auto');
    if (free > 0 && autos.length) for (const t of autos) t.base += free / autos.length;
  }
}

const offsets = (tracks, gap, start, between) => {
  const out = [];
  let p = start;
  for (const t of tracks) { out.push(p); p += t.base + (t.empty ? 0 : gap + between); }
  return out;
};

export function gridIntrinsic(L, box) {
  const { items, cols, gapC } = setup(L, box, null, null);
  const sizes = k => {
    sizeTracks(cols, items, null, gapC, 'col', 'cs', i => { const o = L.outer(i.c); return { min: o[k], max: o[k] }; });
    // fr-Spuren zählen mit ihrem Inhalt
    for (const i of items) if (i.cs === 1 && cols[i.col - 1].max.fr !== undefined) cols[i.col - 1].base = Math.max(cols[i.col - 1].base, L.outer(i.c)[k]);
    return cols.reduce((a, t) => a + t.base, 0) + gapC * Math.max(0, cols.length - 1);
  };
  return { min: sizes('min'), max: sizes('max') };
}

export function layoutGrid(L, box, cw, ch, x0, y0) {
  const s = box.style;
  for (const c of box.children) if (c.out === 'abs') L.addAbs(c, box, x0, y0);
  const { items, cols, rows, gapC, gapR } = setup(L, box, cw, ch);
  const jc = s['justify-content'], ac = s['align-content'];
  sizeTracks(cols, items, cw, gapC, 'col', 'cs', i => { const o = L.outer(i.c); return i.c.style['min-width'] === 'auto' && i.c.style['overflow-x'] === 'visible' ? o : { min: typeof i.c.style['min-width'] === 'number' ? i.c.style['min-width'] : 0, max: o.max }; }, jc === 'normal' || jc === 'stretch');
  const usedW = cols.reduce((a, t) => a + t.base, 0) + gapC * Math.max(0, cols.length - 1);
  const [sx, bx] = distribute(jc, cw - usedW, cols.length);
  const X = offsets(cols, gapC, sx, bx);
  const span = (arr, off, a, n) => off[a + n - 2] + arr[a + n - 2].base - off[a - 1];

  for (const i of items) {
    const c = i.c;
    L.edges(c, cw);
    i.aw = span(cols, X, i.col, i.cs);
    i.j = alignValue(c, box, 'justify');
    const room = i.aw - c.m[1] - c.m[3];
    i.autoM = [typeof c.style['margin-left'] === 'string', typeof c.style['margin-right'] === 'string'];
    const own = L.size(c, 'width', i.aw);
    i.w = c.inner === 'replaced' ? null
      : own !== null ? L.clampW(c, own, i.aw)
        : i.j === 'stretch' && !i.autoM[0] && !i.autoM[1] ? L.clampW(c, Math.max(0, room), i.aw)
          : L.clampW(c, Math.min(Math.max(L.intrinsic(c).min, room), L.intrinsic(c).max), i.aw);
    L.layout(c, i.aw, { w: i.w, cbH: null, shrink: true });
  }
  sizeTracks(rows, items, ch, gapR, 'row', 'rs', i => { const h = i.c.h + i.c.m[0] + i.c.m[2]; return { min: h, max: h }; }, ac === 'normal' || ac === 'stretch');
  const usedH = rows.reduce((a, t) => a + t.base, 0) + gapR * Math.max(0, rows.length - 1);
  const [sy, by] = ch === null ? [0, 0] : distribute(ac, ch - usedH, rows.length);
  const Y = offsets(rows, gapR, sy, by);

  for (const i of items) {
    const c = i.c;
    const ah = span(rows, Y, i.row, i.rs);
    const a = alignValue(c, box);
    if (a === 'stretch' && c.style.height === 'auto' && c.inner !== 'replaced') {
      const h = L.clampH(c, Math.max(0, ah - c.m[0] - c.m[2]), ah);
      if (Math.abs(h - c.h) > 0.01) {
        if (c.inner === 'flex' || c.inner === 'grid') L.layout(c, i.aw, { w: i.w, h, cbH: ah });
        else c.h = h;
      }
    } else if (typeof c.style.height === 'object') L.layout(c, i.aw, { w: i.w, cbH: ah, shrink: true });
    const fx = i.aw - c.w - c.m[1] - c.m[3], fy = ah - c.h - c.m[0] - c.m[2];
    const ox = i.autoM[0] && i.autoM[1] ? fx / 2 : i.autoM[0] ? fx : i.j === 'center' ? fx / 2 : i.j === 'end' ? fx : 0;
    const oy = a === 'center' ? fy / 2 : a === 'end' ? fy : 0;
    c.x = x0 + X[i.col - 1] + c.m[3] + ox;
    c.y = y0 + Y[i.row - 1] + c.m[0] + oy;
  }
  return usedH;
}
