// Layout: Box-Baum -> Geometrie. Koordinaten sind relativ zur Border-Box des
// Containers, erst finalize() rechnet sie in Dokumentkoordinaten (ax, ay) um.
import { resolve } from './css/values.js';
import { fontOf } from './style.js';
import { layoutInline, inlineIntrinsic, baselineOf } from './inline.js';
import { layoutFlex, flexIntrinsic } from './flex.js';
import { layoutGrid, gridIntrinsic } from './grid.js';
import { layoutTable, tableIntrinsic } from './table.js';

const SIDE = ['top', 'right', 'bottom', 'left'];
const isAuto = v => typeof v === 'string';

export class Layout {
  /** measure: { width(font, text), metrics(font) } */
  constructor(measure, viewport) {
    this.measure = measure;
    this.vp = viewport;
    this.abs = new Set();
  }

  run(root) {
    if (!root) return { width: this.vp.width, height: this.vp.height };
    root.parent = null;
    this.edges(root, this.vp.width);
    this.layout(root, this.vp.width, { cbH: this.vp.height });
    root.x = root.m[3];
    root.y = root.m[0];
    this.extent = { w: this.vp.width, h: root.h + root.m[0] + root.m[2] };
    this.finalize(root, 0, 0);
    for (const b of this.abs) this.layoutAbs(b);
    return { width: Math.ceil(this.extent.w), height: Math.ceil(Math.max(this.extent.h, this.vp.height)) };
  }

  // ---------- Bausteine ----------
  edges(box, base) {
    const s = box.style;
    if (box.inner === 'text' || !box.node && !box.pseudo) return;
    const m = [0, 0, 0, 0], p = [0, 0, 0, 0], b = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const v = s['margin-' + SIDE[i]];
      m[i] = isAuto(v) ? 0 : resolve(v, base);
      p[i] = Math.max(0, resolve(s['padding-' + SIDE[i]], base));
      b[i] = s[`border-${SIDE[i]}-width`];
    }
    box.m = m; box.p = p; box.b = b;
  }

  hEdge(b) { return b.b[1] + b.b[3] + b.p[1] + b.p[3]; }
  vEdge(b) { return b.b[0] + b.b[2] + b.p[0] + b.p[2]; }

  newBfc(b) {
    return b.root || b.out || b.atom || b.item || b.inner !== 'flow' || b.style.display === 'flow-root'
      || !(b.style['overflow-x'] === 'visible' || b.style['overflow-x'] === 'clip');
  }

  inlineCtx(b) { return b.inner === 'flow' && !b.children.some(c => !c.out && !c.isInline); }

  /** Angegebene Größe als Border-Box-Maß, sonst null. */
  size(box, prop, base) {
    const v = box.style[prop];
    const horizontal = prop.endsWith('width');
    if (isAuto(v)) {
      if (!horizontal || v === 'auto' || v === 'none') return null;
      if (box.inner === 'replaced') return null; // Bilder & Co.: natürliche Größe
      const i = this.intrinsic(box);
      return v === 'min-content' ? i.min : v === 'max-content' ? i.max : base == null ? i.max : Math.min(i.max, Math.max(i.min, base));
    }
    const r = resolve(v, base, null);
    if (r === null) return null;
    const edge = horizontal ? this.hEdge(box) : this.vEdge(box);
    return box.style['box-sizing'] === 'border-box' ? Math.max(r, edge) : Math.max(0, r) + edge;
  }

  clampW(box, w, base) {
    const max = this.size(box, 'max-width', base), min = this.size(box, 'min-width', base);
    if (max !== null) w = Math.min(w, max);
    if (min !== null) w = Math.max(w, min);
    return w;
  }

  clampH(box, h, base) {
    const max = this.size(box, 'max-height', base), min = this.size(box, 'min-height', base);
    if (max !== null) h = Math.min(h, max);
    if (min !== null) h = Math.max(h, min);
    return h;
  }

  /**
   * Layoutet eine Box. o: { w, h (erzwungene Border-Box), shrink, cbH, bfc, ox, oy }
   * Setzt box.w/box.h; die Position setzt der Aufrufer.
   */
  layout(box, avail, o = {}) {
    this.edges(box, avail);
    const base = o.pctW ?? avail;
    if (box.inner === 'replaced') {
      const [w, h] = this.replaced(box, base, o.cbH ?? null);
      box.w = o.w ?? w;
      box.h = o.h ?? h;
      return;
    }
    let w = o.w ?? null;
    if (w === null) {
      w = this.size(box, 'width', base);
      if (w === null) {
        const free = avail - box.m[1] - box.m[3];
        if (o.shrink || box.inner === 'table') {
          const i = this.intrinsic(box);
          w = Math.min(Math.max(i.min, free), i.max);
        } else w = Math.max(this.hEdge(box), free);
      }
      w = this.clampW(box, w, base);
    }
    box.w = w;

    const fresh = this.newBfc(box);
    box.bfc = fresh ? { floats: [] } : o.bfc || { floats: [] };
    box.ox = fresh ? 0 : o.ox || 0;
    box.oy = fresh ? 0 : o.oy || 0;
    box.lines = null;
    box.placed = [];

    const vEdge = this.vEdge(box);
    let h = o.h ?? this.size(box, 'height', o.cbH ?? null);
    if (h === null && typeof box.style['aspect-ratio'] === 'string' && box.style['aspect-ratio'] !== 'auto') {
      const r = ratio(box.style['aspect-ratio']);
      if (r) h = box.w / r;
    }
    if (h !== null && o.h == null) h = this.clampH(box, h, o.cbH ?? null);
    const cw = Math.max(0, w - this.hEdge(box));
    const ch = h === null ? null : Math.max(0, h - vEdge);
    const x0 = box.b[3] + box.p[3], y0 = box.b[0] + box.p[0];

    let content;
    if (box.inner === 'flex') content = layoutFlex(this, box, cw, ch, x0, y0, o.cbH ?? null);
    else if (box.inner === 'grid') content = layoutGrid(this, box, cw, ch, x0, y0);
    else if (box.inner === 'table') content = layoutTable(this, box, cw, ch, x0, y0);
    else if (this.inlineCtx(box)) content = layoutInline(this, box, cw, x0, y0);
    else content = this.flow(box, cw, ch, x0, y0, h !== null);

    if (fresh) for (const f of box.bfc.floats) content = Math.max(content, f.y1 - y0);
    box.contentH = content;
    if (box.inner === 'table') box.h = Math.max(h ?? 0, content + vEdge);
    else box.h = h ?? this.clampH(box, content + vEdge, o.cbH ?? null);
    if (box.style.display === 'table-cell' && box.node) box.h = Math.max(box.h, content + vEdge);
  }

  // ---------- Blockfluss ----------
  flow(box, cw, ch, x0, y0, fixedH) {
    const fresh = this.newBfc(box);
    const open = !fresh && box.b[0] + box.p[0] === 0;
    let y = y0, first = true;
    let pend = [0, 0]; // offene Außenabstände [positiv, negativ]

    for (const c of box.children) {
      if (c.out === 'abs') { this.addAbs(c, box, x0, y + sum(pend)); continue; }
      if (c.out === 'float') {
        this.layout(c, cw, { shrink: true, cbH: ch });
        this.placeFloat(box, c, x0, cw, y + sum(pend));
        continue;
      }
      this.edges(c, cw);
      const mt = this.marginTop(c, cw);
      const collapsed = merge(pend, mt);
      let top = first && open ? y : y + sum(collapsed);
      const clr = c.style.clear;
      let cleared = false;
      if (clr !== 'none') {
        const b = this.clearance(box, clr);
        if (b > top) { top = b; cleared = true; }
      }

      const ml = c.style['margin-left'], mr = c.style['margin-right'];
      let left = x0, right = x0 + cw;
      if (this.newBfc(c) && box.bfc.floats.length) {
        // Neue Formatierungskontexte weichen Floats als Ganzes aus.
        const need = this.size(c, 'width', cw) ?? Math.min(this.intrinsic(c).min, cw);
        for (;;) {
          [left, right] = this.floatEdges(box, top, 1, x0, x0 + cw);
          if (right - left >= need + c.m[1] + c.m[3] || (left === x0 && right === x0 + cw)) break;
          const n = this.nextFloatBottom(box, top);
          if (n === null) break;
          top = n;
        }
      }
      this.layout(c, right - left, { cbH: ch, bfc: box.bfc, ox: box.ox + left + c.m[3], oy: box.oy + top, pctW: cw });
      const free = right - left - c.w - c.m[1] - c.m[3];
      c.x = left + c.m[3];
      if (isAuto(ml) && free > 0) c.x += isAuto(mr) ? free / 2 : free;
      else if (!isAuto(ml) && free > 0 && box.style['text-align'].startsWith('-webkit-')) c.x += box.style['text-align'] === '-webkit-center' ? free / 2 : free;
      c.y = top;

      const mb = this.marginBottom(c, cw);
      if (c.h === 0 && !this.newBfc(c) && this.vEdge(c) === 0 && !cleared) {
        pend = merge(collapsed, mb); // leerer Block: Abstände fallen durch
        if (first && open) { pend = [0, 0]; }
      } else {
        y = top + c.h;
        pend = mb;
        first = false;
      }
    }
    const closed = fresh || fixedH || box.b[2] + box.p[2] > 0;
    if (closed) y += sum(pend);
    return Math.max(0, y - y0);
  }

  marginTop(c, cw) {
    let r = pair(c.m[0]);
    if (c.inner === 'flow' && !this.newBfc(c) && c.b[0] + c.p[0] === 0 && !this.inlineCtx(c)) {
      const k = c.children.find(x => !x.out);
      if (k && k.style.clear === 'none') { this.edges(k, cw); r = merge(r, this.marginTop(k, cw)); }
    }
    return r;
  }

  marginBottom(c, cw) {
    let r = pair(c.m[2]);
    if (c.inner === 'flow' && !this.newBfc(c) && c.b[2] + c.p[2] === 0 && c.style.height === 'auto' && !this.inlineCtx(c)) {
      const k = c.children.findLast(x => !x.out);
      if (k) r = merge(r, this.marginBottom(k, cw));
    }
    return r;
  }

  // ---------- Floats (Koordinaten relativ zum BFC-Ursprung) ----------
  floatEdges(box, y, h, l, r) {
    const { floats } = box.bfc;
    for (const f of floats) {
      if (f.y1 <= y + box.oy || f.y0 >= y + box.oy + Math.max(h, 0.01)) continue;
      if (f.side === 'left') l = Math.max(l, f.x1 - box.ox);
      else r = Math.min(r, f.x0 - box.ox);
    }
    return [l, r];
  }

  nextFloatBottom(box, y) {
    let n = Infinity;
    for (const f of box.bfc.floats) if (f.y1 > y + box.oy + 0.01 && f.y0 <= y + box.oy) n = Math.min(n, f.y1);
    return n === Infinity ? null : n - box.oy;
  }

  clearance(box, side) {
    let b = -Infinity;
    for (const f of box.bfc.floats) if (side === 'both' || side.endsWith(f.side)) b = Math.max(b, f.y1);
    return b - box.oy;
  }

  placeFloat(box, c, x0, cw, y) {
    const side = c.style.float === 'right' || c.style.float === 'inline-end' ? 'right' : 'left';
    const w = c.w + c.m[1] + c.m[3], h = c.h + c.m[0] + c.m[2];
    for (const f of box.bfc.floats) y = Math.max(y, f.y0 - box.oy);
    if (c.style.clear !== 'none') y = Math.max(y, this.clearance(box, c.style.clear));
    let l, r;
    for (;;) {
      [l, r] = this.floatEdges(box, y, h, x0, x0 + cw);
      if (r - l >= w - 0.01) break;
      const n = this.nextFloatBottom(box, y);
      if (n === null) break;
      y = n;
    }
    const x = side === 'left' ? l : r - w;
    c.x = x + c.m[3];
    c.y = y + c.m[0];
    if (h > 0) box.bfc.floats.push({ side, x0: x + box.ox, x1: x + w + box.ox, y0: y + box.oy, y1: y + h + box.oy });
  }

  // ---------- Eigenbreiten ----------
  /** {min, max} als Border-Box. */
  intrinsic(box, contentOnly = false) {
    const key = contentOnly ? '_content' : '_intr';
    if (box[key]) return box[key];
    this.edges(box, 0);
    const edge = this.hEdge(box);
    let r;
    const w = box.style.width;
    if (box.inner === 'replaced') {
      const [rw] = this.replaced(box, null, null);
      r = { min: typeof w === 'object' || typeof box.style['max-width'] === 'object' ? 0 : rw, max: rw };
    } else if (typeof w === 'number' && !contentOnly) {
      const v = box.style['box-sizing'] === 'border-box' ? Math.max(w, edge) : w + edge;
      r = { min: v, max: v };
      if (box.inner === 'table') { const t = tableIntrinsic(this, box); r = { min: Math.max(v, t.min + edge), max: Math.max(v, t.min + edge) }; }
    } else {
      let c;
      if (box.inner === 'flex') c = flexIntrinsic(this, box);
      else if (box.inner === 'grid') c = gridIntrinsic(this, box);
      else if (box.inner === 'table') c = tableIntrinsic(this, box);
      else if (this.inlineCtx(box)) c = inlineIntrinsic(this, box);
      else {
        c = { min: 0, max: 0 };
        let floats = 0;
        for (const k of box.children) {
          if (k.out === 'abs') continue;
          const i = this.outer(k);
          c.min = Math.max(c.min, i.min);
          if (k.out === 'float') { floats += i.max; c.max = Math.max(c.max, floats); } else c.max = Math.max(c.max, i.max);
        }
      }
      r = { min: c.min + edge, max: c.max + edge };
    }
    const fix = (p, f) => { const v = box.style[p]; if (typeof v === 'number') { const e = box.style['box-sizing'] === 'border-box' ? v : v + edge; r = { min: f(r.min, e), max: f(r.max, e) }; } };
    fix('max-width', Math.min);
    fix('min-width', Math.max);
    return box[key] = r;
  }

  /** Eigenbreiten inklusive Außenabstand. */
  outer(box) {
    const i = this.intrinsic(box), m = box.m[1] + box.m[3];
    return { min: i.min + m, max: i.max + m };
  }

  // ---------- Ersetzte Elemente ----------
  natural(box) {
    const n = box.node, s = box.style;
    const font = fontOf(s), fm = this.measure.metrics(font);
    const lh = this.lineHeight(s);
    if (n.tag === 'img') {
      if (n._img?.width) return [n._img.width, n._img.height, n._img.width / n._img.height];
      const aw = parseFloat(n.get('width')), ah = parseFloat(n.get('height'));
      const r = aw && ah ? aw / ah : null;
      const alt = n.get('alt');
      if (alt && (n._imgState === 'error' || !n.get('src'))) return [this.measure.width(font, alt) + 2, lh, r];
      return [0, 0, r];
    }
    if (n.tag === 'svg') {
      const vb = (n.get('viewbox') || '').trim().split(/[\s,]+/).map(Number);
      const r = vb.length === 4 && vb[3] ? vb[2] / vb[3] : null;
      const w = parseFloat(n.get('width')), h = parseFloat(n.get('height'));
      if (w && h) return [w, h, r || w / h];
      if (w) return [w, r ? w / r : 150, r];
      if (h) return [r ? h * r : 300, h, r];
      return [300, r ? 300 / r : 150, r];
    }
    if (n.tag === 'video') return [300, 150, 2];
    if (n.tag === 'canvas' || n.tag === 'iframe') {
      const num = (k, d) => { const x = parseInt(n.get(k)); return x >= 0 ? x : d; }, w = num('width', 300), h = num('height', 150);
      return [w, h, n.tag === 'canvas' && h ? w / h : null];
    }
    const e = this.hEdge(box), v = this.vEdge(box);
    if (n.tag === 'textarea') return [(parseInt(n.get('cols')) || 20) * s['font-size'] * 0.56 + e, (parseInt(n.get('rows')) || 2) * lh + v, null];
    if (n.tag === 'select') return [Math.max(20, ...n.options.map(o => this.measure.width(font, o.text.trim()))) + e, lh + v, null];
    const t = (n.get('type') || 'text').toLowerCase();
    if (t === 'checkbox' || t === 'radio') return [13, 13, null];
    if (t === 'submit' || t === 'button' || t === 'reset') return [this.measure.width(font, buttonLabel(n)) + e, lh + v, null];
    if (t === 'image') return [n._img?.width || 0, n._img?.height || 0, null];
    return [(parseInt(n.get('size')) || 20) * s['font-size'] * 0.56 + e, Math.max(lh, fm.asc + fm.desc) + v, null];
  }

  replaced(box, base, cbH) {
    this.edges(box, base ?? 0);
    const n = box.node;
    const [nw, nh, r] = this.natural(box);
    const form = n.tag === 'input' || n.tag === 'select' || n.tag === 'textarea';
    const e = form ? 0 : this.hEdge(box), v = form ? 0 : this.vEdge(box);
    let w = this.size(box, 'width', base), h = this.size(box, 'height', cbH);
    const ar = ratio(box.style['aspect-ratio']) || r;
    if (w === null && h === null) { w = nw + e; h = nh + v; if (ar && !nw) h = v; }
    else if (h === null) h = ar ? (w - e) / ar + v : nh + v;
    else if (w === null) w = ar ? (h - v) * ar + e : nw + e;
    const cw = this.clampW(box, w, base);
    if (cw !== w && ar && box.style.height === 'auto') h = (cw - e) / ar + v;
    const chh = this.clampH(box, h, cbH);
    w = chh !== h && ar && box.style.width === 'auto' ? this.clampW(box, (chh - v) * ar + e, base) : cw;
    return [Math.max(0, w), Math.max(0, chh)];
  }

  lineHeight(s) {
    const v = s['line-height'];
    if (typeof v === 'number') return v;
    if (v.num !== undefined) return v.num * s['font-size'];
    const m = this.measure.metrics(fontOf(s));
    return m.asc + m.desc;
  }

  // ---------- Absolute Positionierung ----------
  addAbs(c, container, x, y) { c.sc = container; c.sx = x; c.sy = y; this.abs.add(c); }

  layoutAbs(c) {
    let cb = null;
    const fixed = c.style.position === 'fixed';
    if (!fixed) for (let p = c.parent; p; p = p.parent) if (p.style.position !== 'static' || p.style.transform !== 'none') { cb = p; break; }
    if (c.sc.ax === undefined) return; // Container wurde nicht platziert
    const [X, Y, W, H] = cb ? [cb.ax + cb.b[3], cb.ay + cb.b[0], cb.w - cb.b[1] - cb.b[3], cb.h - cb.b[0] - cb.b[2]] : [0, 0, this.vp.width, this.vp.height];
    this.edges(c, W);
    const s = c.style;
    const l = resolve(s.left, W, null), r = resolve(s.right, W, null), t = resolve(s.top, H, null), b = resolve(s.bottom, H, null);
    const o = { cbH: H, shrink: true, pctW: W };
    const mh = c.m[1] + c.m[3], mv = c.m[0] + c.m[2];
    if (l !== null && r !== null && s.width === 'auto' && c.inner !== 'replaced') o.w = this.clampW(c, Math.max(0, W - l - r - mh), W);
    if (t !== null && b !== null && s.height === 'auto' && c.inner !== 'replaced') o.h = this.clampH(c, Math.max(0, H - t - b - mv), H);
    const sx = c.sc.ax + c.sx, sy = c.sc.ay + c.sy;
    this.layout(c, Math.max(0, l !== null ? W - l - (r || 0) : r !== null ? W - r : W), o);
    let x, y;
    if (l !== null) {
      x = X + l + c.m[3];
      if (r !== null && isAuto(s['margin-left'])) { const f = Math.max(0, W - l - r - c.w); x = X + l + (isAuto(s['margin-right']) ? f / 2 : f); }
    } else if (r !== null) x = X + W - r - c.m[1] - c.w;
    else x = sx + c.m[3];
    if (t !== null) {
      y = Y + t + c.m[0];
      if (b !== null && isAuto(s['margin-top'])) { const f = Math.max(0, H - t - b - c.h); y = Y + t + (isAuto(s['margin-bottom']) ? f / 2 : f); }
    } else if (b !== null) y = Y + H - b - c.m[2] - c.h;
    else y = sy + c.m[0];
    c.cb = cb;
    c.fixed = fixed;
    c.x = x; c.y = y;
    this.finalize(c, 0, 0);
  }

  finalize(box, ax, ay) {
    const s = box.style;
    box.ax = ax + box.x;
    box.ay = ay + box.y;
    if (s.position === 'relative') {
      const W = box.parent?.w ?? this.vp.width, H = box.parent?.h ?? 0;
      const l = resolve(s.left, W, null), r = resolve(s.right, W, null), t = resolve(s.top, H, null), b = resolve(s.bottom, H, null);
      box.ax += l ?? (r !== null ? -r : 0);
      box.ay += t ?? (b !== null ? -b : 0);
    }
    if (!box.fixed && s.visibility !== 'hidden') {
      let clip = false;
      for (let p = box.parent; p && !clip; p = p.parent) clip = p.style['overflow-x'] !== 'visible' && !p.root && p.node?.tag !== 'body';
      if (!clip) {
        this.extent.w = Math.max(this.extent.w, box.ax + box.w);
        this.extent.h = Math.max(this.extent.h, box.ay + box.h);
      }
    }
    if (box.lines) {
      const seen = new Set();
      for (const line of box.lines) for (const f of line.frags) {
        for (let b = f.box; b && b !== box; b = b.parent) {
          if (b.inner !== 'inline' && b.inner !== 'text') continue;
          const X0 = box.ax + f.x, Y0 = box.ay + f.y, X1 = X0 + f.w, Y1 = Y0 + f.h;
          if (!seen.has(b)) { seen.add(b); b.ax = X0; b.ay = Y0; b.w = f.w; b.h = f.h; } else {
            const r = Math.max(b.ax + b.w, X1), q = Math.max(b.ay + b.h, Y1);
            b.ax = Math.min(b.ax, X0); b.ay = Math.min(b.ay, Y0); b.w = r - b.ax; b.h = q - b.ay;
          }
        }
      }
      for (const c of box.placed) this.finalize(c, box.ax, box.ay);
      return;
    }
    for (const c of box.children) if (c.out !== 'abs') this.finalize(c, box.ax, box.ay);
  }

  baseline(box) { return baselineOf(box); }
}

export function ratio(v) {
  const m = /([\d.]+)\s*(?:\/\s*([\d.]+))?/.exec(v);
  return m ? parseFloat(m[1]) / (parseFloat(m[2]) || 1) : null;
}

export function buttonLabel(n) {
  return n.get('value') ?? { submit: 'Senden', reset: 'Zurücksetzen' }[n.get('type')] ?? '';
}

const pair = v => v >= 0 ? [v, 0] : [0, v];
const merge = (a, b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1])];
const sum = p => p[0] + p[1];

/** Inhalt einer Box senkrecht verschieben (vertical-align in Tabellenzellen). */
export function shiftContent(box, dy) {
  if (!dy) return;
  if (box.lines) for (const l of box.lines) { l.y += dy; for (const f of l.frags) { f.y += dy; f.base += dy; } }
  for (const c of new Set([...box.children, ...box.placed])) if (c.inner !== 'text' && c.inner !== 'inline') { c.y += dy; if (c.out === 'abs') c.sy += dy; }
}
