// Paint: Box-Baum -> Display List -> Canvas. Außerdem Treffer-Test auf der Display List.
import { fontOf, colorOf } from './style.js';
import { parseColor, parseLength, computeLength, resolve, words, TRANSPARENT } from './css/values.js';
import { splitTop } from './css/selectors.js';
import { baselineOf } from './inline.js';
import { buttonLabel } from './layout.js';

const CTX = { em: 16, rem: 16, vw: 0, vh: 0 };
const visible = c => c && c !== TRANSPARENT;
const pos = b => b.style.position !== 'static';
const stacks = b => pos(b) || b.style.opacity < 1 || b.style.transform !== 'none' || (b.style['z-index'] !== 'auto' && b.item);
const clips = b => b.style['overflow-x'] !== 'visible' || b.style['overflow-y'] !== 'visible';

export function buildDisplayList(root, { viewport, focus = null }) {
  const ops = [];
  let clipStack = [];
  if (!root) return { ops, background: '#fff' };

  const body = root.children.find(c => c.node?.tag === 'body');
  const bgBox = visible(root.style['background-color']) || root.style['background-image'] !== 'none' ? root : body;
  const background = bgBox && visible(bgBox.style['background-color']) ? bgBox.style['background-color'] : '#fff';

  const radii = b => ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(c => {
    const v = b.style[`border-${c}-radius`];
    return v ? Math.min(resolve(v, Math.min(b.w, b.h)), b.w / 2 + 0.01, b.h / 2 + 0.01) : 0;
  });

  function decorate(b, r = null, first = true, last = true) {
    const s = b.style;
    if (s.visibility === 'hidden') return;
    const x = r ? r.x : b.ax, y = r ? r.y : b.ay, w = r ? r.w : b.w, h = r ? r.h : b.h;
    if (b.node && s['pointer-events'] !== 'none') ops.push({ op: 'hit', x, y, w, h, node: b.node });
    let rad = radii(r ? { style: s, w, h } : b);
    if (!first) rad = [0, rad[1], rad[2], 0];
    if (!last) rad = [rad[0], 0, 0, rad[3]];
    if (s['box-shadow'] !== 'none') for (const sh of shadows(s['box-shadow'], s.color)) ops.push({ op: 'shadow', x, y, w, h, rad, ...sh });
    if (s['mask-image'].includes('url(')) { // Icons: Hintergrundfarbe durch eine Maske
      const img = b.node?._bg?.get(splitTop(s['mask-image'], ',')[0].trim());
      if (img?.width && visible(s['background-color'])) ops.push({ op: 'bgimage', x, y, w, h, rad, img, color: colorOf(s, 'background-color'), size: s['mask-size'], position: s['mask-position'], repeat: s['mask-repeat'] });
      return;
    }
    if (s['background-clip'] === 'text') {
      const g = s['background-image'] !== 'none' && gradient(splitTop(s['background-image'], ',')[0].trim(), w, h, s.color);
      b._textFill = g ? { x, y, w, h, ...g } : visible(s['background-color']) ? colorOf(s, 'background-color') : null;
    } else if (b === bgBox) { // Hintergrund füllt die gesamte Zeichenfläche
      if (s['background-image'] !== 'none') image(b, 0, 0, viewport.docWidth, viewport.docHeight, [0, 0, 0, 0]);
    } else {
      if (visible(s['background-color'])) ops.push({ op: 'rect', x, y, w, h, rad, color: colorOf(s, 'background-color'), node: b.node });
      if (s['background-image'] !== 'none') image(b, x, y, w, h, rad);
    }
    const bw = ['top', 'right', 'bottom', 'left'].map((k, i) => (i === 3 && !first) || (i === 1 && !last) ? 0 : s[`border-${k}-width`]);
    if (bw.some(Boolean)) {
      ops.push({ op: 'border', x, y, w, h, rad, bw, colors: ['top', 'right', 'bottom', 'left'].map(k => colorOf(s, `border-${k}-color`)), styles: ['top', 'right', 'bottom', 'left'].map(k => s[`border-${k}-style`]) });
    }
    if (s['outline-width'] && s['outline-style'] !== 'none') {
      const o = s['outline-width'];
      ops.push({ op: 'border', x: x - o, y: y - o, w: w + 2 * o, h: h + 2 * o, rad: rad.map(q => q && q + o), bw: [o, o, o, o], colors: Array(4).fill(colorOf(s, 'outline-color')), styles: Array(4).fill('solid') });
    }
  }

  /** Für Vorlesehilfen versteckt (clip: rect(0 0 0 0), clip-path: inset(50%)): nichts zeichnen. */
  function clippedAway(s) {
    const m = /^inset\(\s*([\d.]+)%\s*\)/.exec(s['clip-path']);
    if (m && m[1] >= 50) return true;
    return /^rect\(/.test(s.clip) && !/auto/.test(s.clip) && (v => v[2] - v[0] <= 1 && v[1] - v[3] <= 1)(s.clip.slice(5).split(/[\s,]+/).map(parseFloat));
  }

  /** Fläche, deren Hintergrund nur durch die Buchstaben scheint (background-clip: text). */
  function textFill(b) {
    for (let p = b; p; p = p.parent) {
      if (p.style['background-clip'] === 'text' && p.inner !== 'text' && p._textFill) return p._textFill;
      if (p.out || p.atom) break;
    }
    return null;
  }

  function image(b, x, y, w, h, rad) {
    const s = b.style;
    const v = splitTop(s['background-image'], ',')[0].trim();
    const g = gradient(v, w, h, s.color);
    if (g) { ops.push({ op: 'gradient', x, y, w, h, rad, ...g }); return; }
    const img = b.node?._bg?.get(v);
    if (img?.width) ops.push({ op: 'bgimage', x, y, w, h, rad, img, size: s['background-size'], position: s['background-position'], repeat: s['background-repeat'] });
  }

  function decorations(b) {
    const out = [];
    for (let p = b; p; p = p.parent) {
      const l = p.inner === 'text' ? 'none' : p.style['text-decoration-line'];
      if (l !== 'none') out.push({ line: l, color: colorOf(p.style, 'text-decoration-color') });
      if (p.out || p.atom) break;
    }
    return out;
  }

  function lines(b, floats, cx) {
    for (const c of b.placed) if (c.out === 'float') { if (stacks(c)) defer(c, cx); else floats.push(c); }
    findAbs(b, cx);
  }

  function findAbs(b, cx) {
    for (const c of b.children) {
      if (c.out === 'abs') defer(c, cx);
      else if (c.inner === 'inline') findAbs(c, cx);
    }
  }

  function defer(c, cx) {
    if (c.ax === undefined || (c.out === 'abs' && clippedAway(c.style))) return;
    let cl = clipStack;
    if (c.fixed) cl = [];
    else if (c.out === 'abs') {
      const anc = new Set();
      for (let p = c.cb; p; p = p.parent) anc.add(p);
      cl = cl.filter(k => anc.has(k.box));
    }
    const z = c.style['z-index'];
    cx.push({ b: c, z: z === 'auto' ? 0 : z, clips: cl });
  }

  function text(b, f, dx, dy) {
    const s = f.box.style;
    if (s.visibility === 'hidden' || !f.text) return;
    const node = f.box.node, el = node?.type === 'text' ? node.parent : node;
    ops.push({
      op: 'text', x: dx + f.x, y: dy + f.y, w: f.w, h: f.h, base: dy + f.base, text: f.text, font: fontOf(s), color: colorOf(s, '-webkit-text-fill-color'), fill: textFill(f.box),
      ls: s['letter-spacing'] || 0, deco: decorations(f.box), size: s['font-size'], node: s['pointer-events'] === 'none' ? null : el, src: node,
    });
  }

  /** Inhalt eines Formatierungskontexts: Block-Hintergründe, Floats, dann Inhalte. */
  function content(b, cx) {
    const pushClip = clips(b) && !b.root && b.node?.tag !== 'body';
    if (pushClip) {
      const n = b.node;
      const c = { box: b, x: b.ax + b.b[3], y: b.ay + b.b[0], w: b.w - b.b[1] - b.b[3], h: b.h - b.b[0] - b.b[2], rad: radii(b), sx: 0, sy: 0 };
      if (n && /auto|scroll/.test(b.style['overflow-y'])) {
        n._scrollMax = Math.max(0, contentBottom(b) - (c.y + c.h));
        c.sy = n._scroll = Math.min(n._scroll || 0, n._scrollMax);
        ops.push({ op: 'scroller', node: n, x: c.x, y: c.y, w: c.w, h: c.h });
      }
      clipStack = [...clipStack, c];
      ops.push({ op: 'clip', ...c });
    }
    const floats = [], later = [];
    const walk = box => {
      if (box.marker) later.push(() => marker(box));
      if (box.lines) {
        lines(box, floats, cx);
        later.push(() => {
          for (const ln of box.lines) for (const f of ln.frags) {
            if (f.t === 'text') text(box, f, box.ax, box.ay);
            else if (f.t === 'ibox') decorate(f.box, { x: box.ax + f.x, y: box.ay + f.y, w: f.w, h: f.h }, f.first, f.last);
            else if (stacks(f.box)) defer(f.box, cx);
            else atomic(f.box, cx);
          }
        });
        return;
      }
      for (const c of box.children) {
        if (c.ax === undefined) continue;
        if (stacks(c)) defer(c, cx);
        else if (c.out === 'float') floats.push(c);
        else if (c.inner === 'flow' && !clips(c)) { decorate(c); walk(c); } else later.push(() => atomic(c, cx));
      }
    };
    walk(b);
    for (const f of floats) atomic(f, cx);
    for (const f of later) f();
    if (pushClip) { ops.push({ op: 'restore' }); clipStack = clipStack.slice(0, -1); }
  }

  function atomic(b, cx) {
    decorate(b);
    if (b.inner === 'replaced') replaced(b, ops, focus);
    else content(b, cx);
  }

  function marker(b) {
    const s = b.style;
    if (s.visibility === 'hidden') return;
    const font = fontOf(s), base = b.ay + (baselineOf(b) ?? s['font-size']);
    ops.push({ op: 'text', x: b.ax + b.b[3] + b.p[3] - s['font-size'] * 0.5, y: base - s['font-size'], w: 0, h: s['font-size'], base, text: b.marker, font, color: s.color, ls: 0, deco: [], size: s['font-size'], align: 'right' });
  }

  function stacking(b) {
    const s = b.style;
    let depth = 0;
    if (b.fixed) { ops.push({ op: 'fixed' }); depth++; }
    if (s.position === 'sticky' && typeof s.top !== 'string') {
      let p = b.parent;
      while (p && !p.node && p.parent) p = p.parent;
      const max = p ? Math.max(0, p.ay + p.h - p.b[2] - p.p[2] - b.ay - b.h - b.m[2]) : 0, top = resolve(s.top, viewport.height || 0);
      const sc = clipStack.findLast(c => c.sy || /auto|scroll/.test(c.box.style['overflow-y']));
      // Im inneren Scrollbereich steht der Versatz fest, sonst folgt er beim Zeichnen dem Seitenscroll.
      ops.push({ op: 'sticky', y: b.ay, top, max, dy: sc ? Math.max(0, Math.min(max, sc.y + top + sc.sy - b.ay)) : null });
      depth++;
    }
    if (s.opacity < 1) { ops.push({ op: 'opacity', v: s.opacity, x: b.ax, y: b.ay, w: b.w, h: b.h }); depth++; }
    if (s.transform !== 'none') { const m = matrix(s.transform, b); if (m) { ops.push({ op: 'transform', m }); depth++; } }
    const cx = [];
    const at = ops.length;
    if (b.inner === 'inline') { // relativ positionierte Inline-Box: Text wird im Elternblock gezeichnet
      findAbs(b, cx);
    } else atomic(b, cx);
    paintDeferred(cx, at);
    while (depth--) ops.push({ op: 'restore' });
  }

  function paintDeferred(cx, at) {
    cx.sort((p, q) => p.z - q.z);
    const run = e => {
      const saved = clipStack;
      clipStack = e.clips;
      for (const c of e.clips) ops.push({ op: 'clip', ...c });
      stacking(e.b);
      for (const _ of e.clips) ops.push({ op: 'restore' });
      clipStack = saved;
    };
    const neg = cx.filter(e => e.z < 0);
    if (neg.length) { // hinter den Inhalt, aber vor den eigenen Hintergrund einsortieren
      const tail = ops.splice(at);
      const own = tail.findIndex(o => o.op === 'text' || o.op === 'clip');
      const k = own < 0 ? tail.length : Math.min(own, tail.length);
      ops.push(...tail.slice(0, k));
      neg.forEach(run);
      ops.push(...tail.slice(k));
    }
    for (const e of cx) if (e.z >= 0) run(e);
  }

  const cx = [];
  atomic(root, cx);
  paintDeferred(cx, 0);
  return { ops, background };
}

function contentBottom(b) {
  let m = 0;
  if (b.lines) for (const l of b.lines) m = Math.max(m, b.ay + l.y + l.h);
  for (const c of new Set([...b.children, ...b.placed])) {
    if (c.ay === undefined || c.fixed) continue;
    m = Math.max(m, c.ay + c.h + c.m[2]);
    if (!clips(c)) m = Math.max(m, contentBottom(c));
  }
  return m + b.p[2];
}

function replaced(b, ops, focus) {
  const n = b.node, s = b.style;
  if (s.visibility === 'hidden') return;
  const x = b.ax + b.b[3] + b.p[3], y = b.ay + b.b[0] + b.p[0];
  const w = Math.max(0, b.w - b.b[1] - b.b[3] - b.p[1] - b.p[3]), h = Math.max(0, b.h - b.b[0] - b.b[2] - b.p[0] - b.p[2]);
  const font = fontOf(s), size = s['font-size'];
  const label = (t, tx, color = colorOf(s, '-webkit-text-fill-color'), align = 'left') => ops.push({ op: 'text', x: tx, y, w: align === 'left' ? w : 0, h, base: y + h / 2 + size * 0.35, text: t, font, color, ls: 0, deco: [], size, align, control: true });

  if (n.tag === 'img' || n.tag === 'svg' || (n.tag === 'input' && n.get('type') === 'image')) {
    if (n._img?.width) ops.push({ op: 'image', x, y, w, h, img: n._img, fit: s['object-fit'], rad: ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map(c => resolve(s[`border-${c}-radius`], Math.min(w, h))), node: n });
    else if (n.get('alt') && n._imgState === 'error') label(n.get('alt'), x);
    return;
  }
  if (n.tag === 'canvas') { if (n._canvas?.width && n._canvas.height) ops.push({ op: 'image', x, y, w, h, img: n._canvas, fit: s['object-fit'], rad: [0, 0, 0, 0], node: n }); return; }
  if (n.tag === 'iframe') { ops.push({ op: 'frame', x, y, w, h, node: n }); return; }
  if (n.tag === 'video') { ops.push({ op: 'rect', x, y, w, h, rad: [0, 0, 0, 0], color: '#111' }); label('Video: im Chromium-Modus öffnen', x + 12, '#ddd'); return; }

  const type = n.tag === 'input' ? (n.get('type') || 'text').toLowerCase() : n.tag;
  if (type === 'checkbox' || type === 'radio') {
    if (n.checked) ops.push({ op: 'check', x: b.ax, y: b.ay, w: b.w, h: b.h, radio: type === 'radio' });
    return;
  }
  ops.push({ op: 'clip', x: b.ax + b.b[3], y: b.ay + b.b[0], w: b.w - b.b[1] - b.b[3], h: b.h - b.b[0] - b.b[2], rad: [0, 0, 0, 0], sx: 0, sy: 0 });
  if (type === 'submit' || type === 'button' || type === 'reset') label(buttonLabel(n), x + w / 2, s.color, 'center');
  else if (type === 'select') {
    label(n.selectedOption?.text.trim() || '', x);
    ops.push({ op: 'arrow', x: b.ax + b.w - 14, y: b.ay + b.h / 2, color: s.color });
  } else {
    let v = n.value;
    if (type === 'password') v = '•'.repeat(v.length);
    const ph = !v && n.get('placeholder');
    ops.push({ op: 'field', x, y, w, h, text: ph || v, color: ph ? '#77777f' : s.color, font, size, multi: type === 'textarea', caret: focus === n ? Math.min(n.caret ?? v.length, v.length) : -1, value: v, align: s['text-align'] });
  }
  ops.push({ op: 'restore' });
}

// ---------- Werte ----------
const px = (v, base) => { const a = parseLength(v); return a ? resolve(computeLength(a, CTX), base) : null; };

function shadows(v, color) {
  const out = [];
  for (const layer of splitTop(v, ',')) {
    const n = [];
    let c = color, inset = false;
    for (const w of words(layer)) {
      if (w === 'inset') inset = true;
      else if (px(w, 0) !== null) n.push(px(w, 0));
      else { const k = parseColor(w); if (k) c = k === 'currentcolor' ? color : k; }
    }
    if (!inset && n.length >= 2) out.unshift({ dx: n[0], dy: n[1], blur: n[2] || 0, spread: n[3] || 0, color: c });
  }
  return out;
}

function fillOf(g, o) {
  let f;
  if (o.kind === 'linear') {
    const r = o.angle * Math.PI / 180, dx = Math.sin(r) * o.len / 2, dy = -Math.cos(r) * o.len / 2;
    const mx = o.x + o.w / 2, my = o.y + o.h / 2;
    f = g.createLinearGradient(mx - dx, my - dy, mx + dx, my + dy);
  } else f = g.createRadialGradient(o.x + o.cx, o.y + o.cy, 0, o.x + o.cx, o.y + o.cy, o.len || 1);
  for (const s of o.stops) f.addColorStop(Math.max(0, Math.min(1, s.at)), s.c);
  return f;
}

export function gradient(v, w, h, color) {
  const m = /^(?:-webkit-)?(repeating-)?(linear|radial)-gradient\(([^]*)\)$/i.exec(v);
  if (!m) return null;
  const args = splitTop(m[3], ',').map(a => a.trim());
  let angle = 180;
  const head = args[0].toLowerCase();
  let len;
  if (m[2].toLowerCase() === 'linear') {
    const a = /^(-?[\d.]+)(deg|turn|rad|grad)$/.exec(head);
    if (a) { angle = a[1] * { deg: 1, turn: 360, rad: 180 / Math.PI, grad: 0.9 }[a[2]]; args.shift(); }
    else if (head.startsWith('to ')) {
      const t = head.includes('top'), b = head.includes('bottom'), l = head.includes('left'), r = head.includes('right');
      const diag = Math.atan2(h, w) * 180 / Math.PI;
      angle = t && r ? diag : b && r ? 180 - diag : b && l ? 180 + diag : t && l ? 360 - diag : t ? 0 : r ? 90 : l ? 270 : 180;
      args.shift();
    }
    const rad = angle * Math.PI / 180;
    len = Math.abs(w * Math.sin(rad)) + Math.abs(h * Math.cos(rad));
  }
  let cx = w / 2, cy = h / 2;
  if (m[2].toLowerCase() === 'radial') {
    if (/\b(circle|ellipse|at|closest|farthest)\b/.test(head) || (/^[\d.]/.test(head) && !parseColor(head))) {
      const at = /\bat\s+(.+)$/.exec(head);
      if (at) {
        const kw = { left: '0%', right: '100%', top: '0%', bottom: '100%', center: '50%' };
        const p = words(at[1]);
        if (/top|bottom/.test(p[0])) p.reverse();
        cx = px(kw[p[0]] ?? p[0], w) ?? cx; cy = px(kw[p[1]] ?? p[1] ?? '50%', h) ?? cy;
      }
      args.shift();
    }
    len = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
  }
  const stops = [];
  for (const a of args) {
    const p = words(a);
    let c = parseColor(p[0]);
    if (!c) return null;
    if (c === 'currentcolor') c = color;
    const at = p.slice(1).map(q => px(q, len)).filter(q => q !== null);
    if (!at.length) stops.push({ c, at: null });
    for (const q of at) stops.push({ c, at: len ? q / len : 0 });
  }
  if (!stops.length) return null;
  stops[0].at ??= 0;
  stops.at(-1).at ??= 1;
  for (let i = 1, prev = stops[0].at; i < stops.length; i++) {
    if (stops[i].at === null) {
      let j = i;
      while (stops[j].at === null) j++;
      const step = (stops[j].at - prev) / (j - i + 1);
      for (let k = i; k < j; k++) stops[k].at = prev + step * (k - i + 1);
    }
    prev = stops[i].at = Math.max(prev, stops[i].at);
  }
  return { kind: m[2].toLowerCase(), angle, len, cx, cy, stops };
}

const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

export function matrix(v, b) {
  const cx = b.ax + b.w / 2, cy = b.ay + b.h / 2;
  let m = [1, 0, 0, 1, cx, cy];
  for (const [, fn, arg] of v.matchAll(/([\w]+)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    const a = splitTop(arg, ',').map(x => x.trim());
    const n = a.map(parseFloat);
    const deg = x => parseFloat(x) * (/turn$/.test(x) ? 360 : /rad$/.test(x) ? 180 / Math.PI : 1) * Math.PI / 180;
    let k = null;
    switch (fn.toLowerCase()) {
      case 'translate': case 'translate3d': k = [1, 0, 0, 1, px(a[0], b.w) || 0, px(a[1] || '0', b.h) || 0]; break;
      case 'translatex': k = [1, 0, 0, 1, px(a[0], b.w) || 0, 0]; break;
      case 'translatey': k = [1, 0, 0, 1, 0, px(a[0], b.h) || 0]; break;
      case 'scale': case 'scale3d': k = [n[0], 0, 0, n[1] ?? n[0], 0, 0]; break;
      case 'scalex': k = [n[0], 0, 0, 1, 0, 0]; break;
      case 'scaley': k = [1, 0, 0, n[0], 0, 0]; break;
      case 'rotate': case 'rotatez': { const r = deg(a[0]); k = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]; break; }
      case 'skewx': k = [1, 0, Math.tan(deg(a[0])), 1, 0, 0]; break;
      case 'skewy': k = [1, Math.tan(deg(a[0])), 0, 1, 0, 0]; break;
      case 'matrix': if (n.length === 6) k = n; break;
    }
    if (k && k.every(Number.isFinite)) m = mul(m, k);
  }
  return mul(m, [1, 0, 0, 1, -cx, -cy]);
}

const stickyOffset = (o, scroll) => o.dy ?? Math.max(0, Math.min(o.max, scroll.y + o.top - o.y));

// ---------- Treffer-Test ----------
/** Oberster Knoten am Punkt (Dokumentkoordinaten). what: 'hit' | 'scroller' */
export function hitTest(list, x, y, scroll, what = 'hit') {
  let hit = null;
  let st = { x, y, on: true };
  const stack = [];
  for (const o of list.ops) {
    switch (o.op) {
      case 'restore': st = stack.pop(); break;
      case 'fixed': stack.push(st); st = { ...st, x: x - scroll.x, y: y - scroll.y }; break;
      case 'opacity': stack.push(st); break;
      case 'sticky': stack.push(st); st = { ...st, y: st.y - stickyOffset(o, scroll) }; break;
      case 'clip': {
        stack.push(st);
        const inside = st.x >= o.x && st.x < o.x + o.w && st.y >= o.y && st.y < o.y + o.h;
        st = { x: st.x + o.sx, y: st.y + o.sy, on: st.on && inside };
        break;
      }
      case 'transform': {
        stack.push(st);
        const [a, b, c, d, e, f] = o.m, det = a * d - b * c, dx = st.x - e, dy = st.y - f;
        st = det ? { x: (d * dx - c * dy) / det, y: (a * dy - b * dx) / det, on: st.on } : { ...st, on: false };
        break;
      }
      case 'hit': case 'text': case 'scroller':
        if ((o.op === 'text' ? 'hit' : o.op) === what && o.node && st.on && st.x >= o.x && st.x < o.x + o.w && st.y >= o.y && st.y < o.y + o.h) hit = o.node;
    }
  }
  return hit;
}

// ---------- Raster ----------
function roundRect(g, x, y, w, h, rad) {
  g.beginPath();
  if (rad.some(r => r > 0)) g.roundRect(x, y, w, h, rad.map(r => Math.max(0, r)));
  else g.rect(x, y, w, h);
}

/** Display List auf einen 2D-Kontext zeichnen; nur der sichtbare Ausschnitt. */
export function raster(g, list, { width, height, scroll, scale, selection = null, nested = false }) {
  if (!nested) g.setTransform(scale, 0, 0, scale, 0, 0);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, width, height);
  g.fillStyle = list.background;
  g.fillRect(0, 0, width, height);
  const snap = v => Math.round(v * scale) / scale;
  snap.scale = scale;
  g.save();
  g.translate(-scroll.x, snap(-scroll.y));
  g.textBaseline = 'alphabetic';
  let free = 0; // >0: innerhalb von fixed/transform/scroll, dort nicht ausblenden
  const stack = [];
  const top = scroll.y - 40, bottom = scroll.y + height + 40;
  let drawn = 0;

  for (let i = 0; i < list.ops.length; i++) {
    const o = list.ops[i];
    if (o.op === 'restore') { g.restore(); free = stack.pop(); continue; }
    if (o.op === 'fixed') { g.save(); stack.push(free); free++; g.translate(scroll.x, scroll.y); continue; }
    if (o.op === 'sticky') { g.save(); stack.push(free); free++; g.translate(0, stickyOffset(o, scroll)); continue; }
    if (o.op === 'opacity') { g.save(); stack.push(free); g.globalAlpha *= o.v; continue; }
    if (o.op === 'transform') { g.save(); stack.push(free); free++; g.transform(...o.m); continue; }
    if (o.op === 'clip') {
      g.save(); stack.push(free);
      roundRect(g, o.x, o.y, o.w, o.h, o.rad);
      g.clip();
      if (o.sy || o.sx) { g.translate(-o.sx, -o.sy); free++; }
      continue;
    }
    if (o.op === 'hit' || o.op === 'scroller') continue;
    if (!free && (o.y + o.h < top || o.y > bottom)) continue;
    drawn++;
    draw(g, o, i, snap, selection);
  }
  g.restore();
  return drawn;
}

function draw(g, o, i, snap, selection) {
  switch (o.op) {
    case 'rect': {
      g.fillStyle = o.color;
      if (o.rad.some(Boolean)) { roundRect(g, o.x, o.y, o.w, o.h, o.rad); g.fill(); } else {
        const x = snap(o.x), y = snap(o.y);
        g.fillRect(x, y, snap(o.x + o.w) - x, snap(o.y + o.h) - y);
      }
      break;
    }
    case 'gradient': {
      g.fillStyle = fillOf(g, o);
      roundRect(g, o.x, o.y, o.w, o.h, o.rad);
      g.fill();
      break;
    }
    case 'shadow': {
      const { x, y, w, h, spread: s } = o;
      g.save();
      g.beginPath();
      g.rect(x - 500, y - 500, w + 1000, h + 1000);
      if (o.rad.some(Boolean)) g.roundRect(x, y, w, h, o.rad); else g.rect(x, y, w, h);
      g.clip('evenodd');
      // Schatten eines weit entfernten Rechtecks: nur der Schatten selbst wird sichtbar.
      const far = 1e4, k = g.getTransform().a || 1;
      g.shadowColor = o.color; g.shadowBlur = o.blur * k;
      g.shadowOffsetX = (o.dx + far) * k; g.shadowOffsetY = o.dy * k;
      g.fillStyle = '#000';
      roundRect(g, x - s - far, y - s, w + 2 * s, h + 2 * s, o.rad.map(r => r && r + s));
      g.fill();
      g.restore();
      break;
    }
    case 'border': border(g, o, snap); break;
    case 'frame': {
      const p = o.node._frame;
      if (!p?.doc) break;
      g.save();
      g.beginPath(); g.rect(o.x, o.y, o.w, o.h); g.clip();
      g.translate(o.x, o.y);
      raster(g, p.list, { width: p.viewport.width, height: p.viewport.height, scroll: p.scroll, scale: snap.scale, selection: p.selection, nested: true });
      g.restore();
      break;
    }
    case 'text': {
      g.font = o.font;
      g.letterSpacing = o.ls + 'px';
      g.textAlign = o.align || 'left';
      const sel = selection?.range(i);
      if (sel) {
        const a = g.measureText(o.text.slice(0, sel[0])).width, b = g.measureText(o.text.slice(0, sel[1])).width;
        g.fillStyle = 'rgba(91, 61, 255, .32)';
        g.fillRect(o.x + a, o.y, b - a, o.h);
      }
      if (o.fill) { g.fillStyle = typeof o.fill === 'string' ? o.fill : fillOf(g, o.fill); g.fillText(o.text, o.x, snap(o.base)); }
      g.fillStyle = o.color;
      g.fillText(o.text, o.x, snap(o.base));
      for (const d of o.deco) {
        g.fillStyle = d.color;
        const t = Math.max(1, Math.round(o.size / 16));
        if (d.line.includes('underline')) g.fillRect(o.x, snap(o.base + o.size * 0.11), o.w, t);
        if (d.line.includes('line-through')) g.fillRect(o.x, snap(o.base - o.size * 0.28), o.w, t);
        if (d.line.includes('overline')) g.fillRect(o.x, snap(o.y), o.w, t);
      }
      g.textAlign = 'left';
      g.letterSpacing = '0px';
      break;
    }
    case 'image': {
      let { x, y, w, h } = o;
      const iw = o.img.width, ih = o.img.height;
      g.save();
      roundRect(g, x, y, w, h, o.rad);
      g.clip();
      if (o.fit !== 'fill') {
        let k = o.fit === 'cover' ? Math.max(w / iw, h / ih) : o.fit === 'none' ? 1 : Math.min(w / iw, h / ih);
        if (o.fit === 'scale-down') k = Math.min(1, k);
        x += (w - iw * k) / 2; y += (h - ih * k) / 2; w = iw * k; h = ih * k;
      }
      if (w > 0 && h > 0) g.drawImage(o.img, x, y, w, h);
      g.restore();
      break;
    }
    case 'bgimage': bgImage(g, o); break;
    case 'check':
      g.fillStyle = g.strokeStyle = '#4a2bff';
      if (o.radio) { g.beginPath(); g.arc(o.x + o.w / 2, o.y + o.h / 2, o.w * 0.27, 0, 7); g.fill(); } else {
        roundRect(g, o.x, o.y, o.w, o.h, [3, 3, 3, 3]); g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 1.8; g.beginPath();
        g.moveTo(o.x + o.w * 0.22, o.y + o.h * 0.52); g.lineTo(o.x + o.w * 0.42, o.y + o.h * 0.72); g.lineTo(o.x + o.w * 0.78, o.y + o.h * 0.28); g.stroke();
      }
      break;
    case 'arrow':
      g.strokeStyle = o.color; g.lineWidth = 1.4; g.beginPath();
      g.moveTo(o.x, o.y - 2); g.lineTo(o.x + 4, o.y + 2); g.lineTo(o.x + 8, o.y - 2); g.stroke();
      break;
    case 'field': field(g, o); break;
  }
}

function field(g, o) {
  g.font = o.font;
  g.fillStyle = o.color;
  const lh = o.size * 1.25;
  if (!o.multi) {
    const base = o.y + o.h / 2 + o.size * 0.35;
    const caretX = o.caret >= 0 ? g.measureText(o.value.slice(0, o.caret)).width : 0;
    const off = Math.max(0, caretX - o.w + 2);
    const tw = g.measureText(o.text).width;
    const ax = tw < o.w && o.align === 'center' ? (o.w - tw) / 2 : 0;
    g.fillText(o.text, o.x - off + ax, base);
    if (o.caret >= 0) g.fillRect(o.x + caretX - off + ax, base - o.size, 1, o.size * 1.25);
    return;
  }
  // Textarea: zeichenweise umbrechen und Caret-Position mitführen
  let y = o.y + o.size, line = '', n = 0;
  const caret = () => { if (n === o.caret) g.fillRect(o.x + g.measureText(line).width, y - o.size * 0.9, 1, o.size * 1.15); };
  for (const c of o.text) {
    caret();
    if (c === '\n' || g.measureText(line + c).width > o.w) { g.fillText(line, o.x, y); y += lh; line = ''; }
    if (c !== '\n') line += c;
    n += c.length;
  }
  g.fillText(line, o.x, y);
  caret();
}

function bgImage(g, o) {
  if (o.color) { // Maske auf eigener Fläche einfärben, dann übernehmen
    const k = g.getTransform().a || 1, w = Math.ceil(o.w * k), h = Math.ceil(o.h * k);
    if (w < 1 || h < 1 || w * h > 4e6) return;
    const c = new OffscreenCanvas(w, h), m = c.getContext('2d');
    m.scale(k, k);
    bgImage(m, { ...o, x: 0, y: 0, color: null });
    m.globalCompositeOperation = 'source-in';
    m.fillStyle = o.color;
    m.fillRect(0, 0, o.w + 1, o.h + 1);
    g.drawImage(c, o.x, o.y, w / k, h / k);
    return;
  }
  let iw = o.img.width, ih = o.img.height;
  const size = words(splitTop(o.size, ',')[0]);
  if (size[0] === 'cover' || size[0] === 'contain') {
    const k = Math[size[0] === 'cover' ? 'max' : 'min'](o.w / iw, o.h / ih);
    iw *= k; ih *= k;
  } else {
    const r = iw / ih, w = size[0] === 'auto' ? null : px(size[0], o.w), h = !size[1] || size[1] === 'auto' ? null : px(size[1], o.h);
    if (w !== null) { iw = w; ih = h ?? w / r; } else if (h !== null) { ih = h; iw = h * r; }
  }
  if (!(iw > 0.5 && ih > 0.5)) return;
  const kw = { left: '0%', right: '100%', top: '0%', bottom: '100%', center: '50%' };
  let p = words(splitTop(o.position, ',')[0]);
  if (/top|bottom/.test(p[0]) || /left|right/.test(p[1] || '')) p = [p[1] ?? 'center', p[0]];
  const at = (v, room) => px(kw[v] ?? v ?? '50%', room) ?? 0;
  const X = o.x + at(p[0], o.w - iw), Y = o.y + at(p[1] ?? '50%', o.h - ih);
  g.save();
  roundRect(g, o.x, o.y, o.w, o.h, o.rad);
  g.clip();
  const rx = o.repeat === 'repeat' || o.repeat === 'repeat-x', ry = o.repeat === 'repeat' || o.repeat === 'repeat-y';
  const x0 = rx ? X - Math.ceil((X - o.x) / iw) * iw : X, y0 = ry ? Y - Math.ceil((Y - o.y) / ih) * ih : Y;
  let n = 0;
  for (let y = y0; y < o.y + o.h && n < 4000; y += ih) {
    for (let x = x0; x < o.x + o.w && n < 4000; x += iw) { g.drawImage(o.img, x, y, iw, ih); n++; if (!rx) break; }
    if (!ry) break;
  }
  g.restore();
}

function border(g, o, snap) {
  const { bw, colors, styles, rad } = o;
  const same = bw.every(b => b === bw[0]) && colors.every(c => c === colors[0]) && styles.every(s => s === styles[0]);
  if (same && (rad.some(Boolean) || styles[0] === 'dashed' || styles[0] === 'dotted')) {
    const b = bw[0];
    g.strokeStyle = colors[0];
    g.lineWidth = b;
    g.setLineDash(styles[0] === 'dashed' ? [b * 3, b * 2] : styles[0] === 'dotted' ? [b, b] : []);
    roundRect(g, o.x + b / 2, o.y + b / 2, Math.max(0, o.w - b), Math.max(0, o.h - b), rad.map(r => Math.max(0, r - b / 2)));
    g.stroke();
    g.setLineDash([]);
    return;
  }
  g.save();
  if (rad.some(Boolean)) { roundRect(g, o.x, o.y, o.w, o.h, rad); g.clip(); }
  const x0 = snap(o.x), y0 = snap(o.y), x1 = snap(o.x + o.w), y1 = snap(o.y + o.h);
  const [t, r, b, l] = bw;
  // Seiten als Trapeze, damit verschiedenfarbige Ecken diagonal stoßen.
  const quads = [
    [x0, y0, x1, y0, x1 - r, y0 + t, x0 + l, y0 + t], [x1, y0, x1, y1, x1 - r, y1 - b, x1 - r, y0 + t],
    [x1, y1, x0, y1, x0 + l, y1 - b, x1 - r, y1 - b], [x0, y1, x0, y0, x0 + l, y0 + t, x0 + l, y1 - b],
  ];
  quads.forEach((q, i) => {
    if (!bw[i] || colors[i] === TRANSPARENT) return;
    const st = styles[i];
    const light = (st === 'inset' && i > 0 && i < 3) || (st === 'outset' && (i === 0 || i === 3));
    g.globalAlpha = g.globalAlpha * (light ? 0.45 : 1);
    g.fillStyle = colors[i];
    g.beginPath();
    g.moveTo(q[0], q[1]); g.lineTo(q[2], q[3]); g.lineTo(q[4], q[5]); g.lineTo(q[6], q[7]);
    g.fill();
    if (light) g.globalAlpha /= 0.45;
  });
  g.restore();
}
