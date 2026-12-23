// Flexbox.
import { resolve } from './css/values.js';

const isAuto = v => typeof v === 'string';
const inFlow = box => box.children.filter(c => !c.out);
const ordered = box => { const k = inFlow(box); return k.some(c => c.style.order) ? k.sort((a, b) => a.style.order - b.style.order) : k; };
const isRow = s => !s['flex-direction'].startsWith('column');

export function flexIntrinsic(L, box) {
  const s = box.style, gap = resolve(s['column-gap'], 0);
  let min = 0, max = 0, n = 0;
  for (const c of inFlow(box)) {
    const i = L.outer(c);
    if (isRow(s)) {
      const basis = c.style['flex-basis'];
      const b = typeof basis === 'number' && basis > 0 ? basis + c.m[1] + c.m[3] : 0;
      max += Math.max(i.max, b);
      min = s['flex-wrap'] === 'nowrap' ? min + i.min : Math.max(min, i.min);
      n++;
    } else { min = Math.max(min, i.min); max = Math.max(max, i.max); }
  }
  const g = gap * Math.max(0, n - 1);
  return { min: min + (s['flex-wrap'] === 'nowrap' ? g : 0), max: max + g };
}

export function alignValue(item, container, prop = 'align') {
  let a = item.style[prop + '-self'];
  if (a === 'auto') a = container.style[prop + '-items'];
  a = a.replace(/^(safe|unsafe|first|last)\s+/, '');
  return { normal: 'stretch', 'flex-start': 'start', 'flex-end': 'end', 'self-start': 'start', 'self-end': 'end', left: 'start', right: 'end' }[a] ?? a;
}

/** [Startversatz, zusätzlicher Abstand] für justify-content. */
export function distribute(mode, free, n) {
  if (free <= 0 && mode.startsWith('space')) return [0, 0];
  switch (mode) {
    case 'center': return [free / 2, 0];
    case 'flex-end': case 'end': case 'right': return [free, 0];
    case 'space-between': return n > 1 ? [0, free / (n - 1)] : [0, 0];
    case 'space-around': return [free / n / 2, free / n];
    case 'space-evenly': return [free / (n + 1), free / (n + 1)];
    default: return [0, 0];
  }
}

export function layoutFlex(L, box, cw, ch, x0, y0) {
  const s = box.style, row = isRow(s);
  const rev = s['flex-direction'].endsWith('reverse');
  const wrap = s['flex-wrap'] !== 'nowrap' && row;
  const gapM = resolve(s[row ? 'column-gap' : 'row-gap'], row ? cw : ch ?? 0);
  const gapC = resolve(s[row ? 'row-gap' : 'column-gap'], row ? ch ?? 0 : cw);
  for (const c of box.children) if (c.out === 'abs') absStatic(L, box, c, x0, y0, cw, ch);

  const kids = ordered(box);
  const avail = row ? cw : ch;
  const [mA, mB] = row ? [3, 1] : [0, 2]; // Randindizes der Hauptachse
  const [cA, cB] = row ? [0, 2] : [3, 1];
  const name = ['top', 'right', 'bottom', 'left'];

  const items = kids.map(c => {
    L.edges(c, cw);
    const st = c.style;
    const it = { c, g: st['flex-grow'], s: st['flex-shrink'], m: c.m[mA] + c.m[mB], cm: c.m[cA] + c.m[cB], align: alignValue(c, box) };
    const edge = row ? L.hEdge(c) : L.vEdge(c);
    let basis = null;
    if (st['flex-basis'] !== 'auto' && !isAuto(st['flex-basis'])) {
      const v = resolve(st['flex-basis'], avail, null);
      if (v !== null) basis = st['box-sizing'] === 'border-box' ? Math.max(v, edge) : v + edge;
    }
    if (row) {
      if (basis === null) basis = L.size(c, 'width', cw) ?? L.intrinsic(c).max;
      it.min = st['min-width'] === 'auto'
        ? (st['overflow-x'] === 'visible' ? Math.min(L.intrinsic(c, true).min, L.size(c, 'width', cw) ?? Infinity, L.size(c, 'max-width', cw) ?? Infinity) : edge)
        : L.size(c, 'min-width', cw) ?? 0;
      it.max = L.size(c, 'max-width', cw) ?? Infinity;
    } else {
      it.w = crossWidth(L, c, it, cw);
      const own = L.size(c, 'height', ch);
      let content = null;
      const measure = () => { if (content === null) { L.layout(c, cw, { w: it.w, cbH: null }); content = c.inner === 'replaced' ? c.h : c.contentH + edge; } return content; };
      if (basis === null) basis = own ?? (measure(), c.h);
      it.min = st['min-height'] === 'auto' ? (st['overflow-y'] === 'visible' && ch !== null ? Math.min(measure(), own ?? Infinity) : 0) : L.size(c, 'min-height', ch) ?? 0;
      it.max = L.size(c, 'max-height', ch) ?? Infinity;
    }
    it.basis = basis;
    it.size = Math.max(it.min, Math.min(it.max, basis));
    return it;
  });

  // Zeilen bilden
  const lines = [];
  let cur = [], used = 0;
  for (const it of items) {
    const need = it.size + it.m + (cur.length ? gapM : 0);
    if (wrap && cur.length && used + need > avail + 0.01) { lines.push(cur); cur = []; used = 0; }
    used += it.size + it.m + (cur.length ? gapM : 0);
    cur.push(it);
  }
  if (cur.length) lines.push(cur);

  let cross = 0;
  const single = lines.length === 1;
  const extra = [];
  for (const line of lines) {
    if (avail !== null) flexLengths(line, avail - gapM * (line.length - 1));
    let lc = 0, up = 0, down = 0;
    for (const it of line) {
      if (row) { L.layout(it.c, cw, { w: it.size, cbH: ch }); it.cs = it.c.h; } else it.cs = it.w;
      if (row && it.align === 'baseline') {
        it.bl = (L.baseline(it.c) ?? it.cs) + it.c.m[0];
        up = Math.max(up, it.bl); down = Math.max(down, it.cs + it.cm - it.bl);
      }
      lc = Math.max(lc, it.cs + it.cm);
    }
    line.up = up;
    lc = Math.max(lc, up + down);
    if (single || !row) { if (!row) lc = cw; else if (ch !== null) lc = ch; else if (!wrap) { const mh = L.size(box, 'min-height', null); if (mh !== null) lc = Math.max(lc, mh - L.vEdge(box)); } }
    extra.push(lc);
  }
  // align-content: normal/stretch verteilt freien Platz auf mehrere Zeilen
  let lineOff = 0, lineGap = 0;
  if (!single && row && ch !== null) {
    const free = ch - extra.reduce((a, b) => a + b, 0) - gapC * (lines.length - 1);
    const ac = s['align-content'];
    if (free > 0) { if (ac === 'normal' || ac === 'stretch') extra.forEach((_, i) => { extra[i] += free / lines.length; }); else [lineOff, lineGap] = distribute(ac, free, lines.length); }
  }

  let mainMax = 0;
  cross = lineOff;
  const order = s['flex-wrap'] === 'wrap-reverse' ? [...lines.keys()].reverse() : [...lines.keys()];
  for (const li of order) {
    const line = lines[li], lc = extra[li];
    const total = line.reduce((a, i) => a + i.size + i.m, 0) + gapM * (line.length - 1);
    const room = avail ?? Math.max(total, (L.size(box, 'min-height', null) ?? 0) - L.vEdge(box));
    let free = room - total;
    const autos = free > 0 ? line.reduce((a, i) => a + isAuto(i.c.style['margin-' + name[mA]]) + isAuto(i.c.style['margin-' + name[mB]]), 0) : 0;
    const share = autos ? free / autos : 0;
    let jc = s['justify-content'];
    if (rev) jc = { normal: 'end', 'flex-start': 'end', 'flex-end': 'start' }[jc] ?? jc;
    const [start, between] = autos ? [0, 0] : distribute(jc, free, line.length);
    let pos = start;
    for (const it of rev ? [...line].reverse() : line) {
      const c = it.c, st = c.style;
      const m0 = c.m[mA] + (isAuto(st['margin-' + name[mA]]) ? share : 0), m1 = c.m[mB] + (isAuto(st['margin-' + name[mB]]) ? share : 0);
      const ca = isAuto(st['margin-' + name[cA]]), cb = isAuto(st['margin-' + name[cB]]);
      const stretch = it.align === 'stretch' && !ca && !cb;
      if (row) {
        if (stretch && st.height === 'auto' && c.inner !== 'replaced') {
          const h = L.clampH(c, lc - it.cm, ch);
          if (Math.abs(h - c.h) > 0.01) {
            if (c.inner === 'flex' || c.inner === 'grid') L.layout(c, cw, { w: it.size, h, cbH: ch });
            else c.h = h;
          }
        }
        it.cs = c.h;
      } else if (Math.abs(c.h - it.size) > 0.01 || c.w !== it.w || c.contentH === undefined) L.layout(c, cw, { w: it.w, h: it.size, cbH: ch });
      const spare = lc - it.cs - it.cm;
      let off = c.m[cA];
      if (ca || cb) off += spare > 0 ? (ca && cb ? spare / 2 : ca ? spare : 0) : 0;
      else if (it.align === 'center') off += spare / 2;
      else if (it.align === 'end') off += spare;
      else if (it.align === 'baseline' && row) off += line.up - it.bl;
      if (row) { c.x = x0 + pos + m0; c.y = y0 + cross + off; } else { c.x = x0 + cross + off; c.y = y0 + pos + m0; }
      pos += m0 + it.size + m1 + gapM + between;
    }
    mainMax = Math.max(mainMax, total);
    cross += lc + gapC + lineGap;
  }
  return row ? Math.max(0, cross - gapC - lineGap) : mainMax;
}

function crossWidth(L, c, it, cw) {
  const own = L.size(c, 'width', cw);
  if (own !== null) return L.clampW(c, own, cw);
  const auto = isAuto(c.style['margin-left']) || isAuto(c.style['margin-right']);
  if (c.inner === 'replaced') return L.replaced(c, cw, null)[0];
  if (it.align === 'stretch' && !auto) return L.clampW(c, Math.max(0, cw - it.cm), cw);
  const i = L.intrinsic(c);
  return L.clampW(c, Math.min(Math.max(i.min, cw - it.cm), i.max), cw);
}

/** Flexible Längen auflösen (Spec 9.7). */
function flexLengths(line, avail) {
  const sumBase = line.reduce((a, i) => a + i.size + i.m, 0);
  const grow = sumBase < avail;
  for (const i of line) { i.frozen = (grow ? i.g : i.s) === 0 || (grow ? i.basis > i.size : i.basis < i.size); }
  const target = i => i.frozen ? i.size : i.basis;
  for (let guard = 0; guard < line.length + 1; guard++) {
    const live = line.filter(i => !i.frozen);
    if (!live.length) return;
    let free = avail - line.reduce((a, i) => a + target(i) + i.m, 0);
    const factor = live.reduce((a, i) => a + (grow ? i.g : i.s * i.basis), 0);
    const raw = live.reduce((a, i) => a + (grow ? i.g : i.s), 0);
    if (raw < 1) free *= raw;
    let viol = 0;
    for (const i of live) {
      const v = i.basis + (factor ? free * (grow ? i.g : i.s * i.basis) / factor : 0);
      i.size = Math.max(i.min, Math.min(i.max, v));
      i.v = i.size - v;
      viol += i.v;
    }
    for (const i of live) if (Math.abs(viol) < 0.001 || (viol > 0 ? i.v > 0 : i.v < 0)) i.frozen = true;
  }
}

/** Statische Position absolut positionierter Kinder: Ausrichtung des Containers gilt auch für sie. */
function absStatic(L, box, c, x0, y0, cw, ch) {
  const s = box.style, row = isRow(s);
  L.edges(c, cw);
  const a = alignValue(c, box), j = s['justify-content'];
  const [h, v] = row ? [j, a] : [a, j];
  let x = x0, y = y0;
  if (h === 'center' || h === 'end' || h === 'flex-end') x += (cw - L.outer(c).max) * (h === 'center' ? 0.5 : 1);
  if ((v === 'center' || v === 'end') && ch !== null) {
    L.layout(c, cw, { shrink: true });
    y += (ch - c.h - c.m[0] - c.m[2]) * (v === 'center' ? 0.5 : 1);
  }
  L.addAbs(c, box, x, y);
}
