// CSS-Werte: Längen inkl. calc(), Farben, Auflösen von Kurzschreibweisen.
import { splitTop } from './selectors.js';

export const GLOBAL = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);

// ---------- Längen ----------
const ABS = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };
const UNITS = /^(px|pt|pc|in|cm|mm|q|em|rem|ex|ch|lh|rlh|%|[sld]?v(?:w|h|min|max|i|b)|fr|deg|rad|turn|grad|s|ms)?$/i;
const lenCache = new Map();

/** Text -> AST oder null. */
export function parseLength(s) {
  if (typeof s !== 'string') return null;
  if (lenCache.has(s)) return lenCache.get(s);
  let r = null;
  try {
    const toks = s.toLowerCase().match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?(?:%|[a-z]+)?|[a-z-]+\(|[()+*/,-]|\s+|[^]/g) || [];
    const p = { toks, i: 0 };
    r = sum(p);
    if (p.i < toks.length) r = null;
  } catch { r = null; }
  if (lenCache.size > 5000) lenCache.clear();
  lenCache.set(s, r);
  return r;
}

const ws = p => { while (p.toks[p.i]?.trim() === '' && p.i < p.toks.length) p.i++; };

function sum(p, inCalc = false) {
  let a = product(p, inCalc);
  for (;;) {
    const save = p.i;
    ws(p);
    const t = p.toks[p.i];
    if (inCalc && (t === '+' || t === '-')) { p.i++; a = { op: t, a, b: product(p, true) }; } else { p.i = save; if (inCalc) ws(p); return a; }
  }
}

function product(p, inCalc) {
  let a = atom(p);
  for (;;) {
    const save = p.i;
    ws(p);
    const t = p.toks[p.i];
    if (inCalc && (t === '*' || t === '/')) { p.i++; a = { op: t, a, b: atom(p) }; } else { p.i = save; return a; }
  }
}

function atom(p) {
  ws(p);
  const t = p.toks[p.i++];
  if (t === undefined) throw 0;
  const m = /^([+-]?[\d.]+(?:e[+-]?\d+)?)(.*)$/.exec(t);
  if (m) {
    if (!UNITS.test(m[2])) throw 0;
    return { n: parseFloat(m[1]), u: m[2] };
  }
  const fn = t === '(' ? 'calc' : t.endsWith('(') ? t.slice(0, -1) : null;
  if (!['calc', '-webkit-calc', 'min', 'max', 'clamp'].includes(fn)) throw 0;
  const args = [sum(p, true)];
  while (p.toks[p.i] === ',') { p.i++; args.push(sum(p, true)); }
  if (p.toks[p.i++] !== ')') throw 0;
  return fn.endsWith('calc') ? args[0] : { fn, args };
}

/** AST + Kontext {em, rem, vw, vh} -> Zahl (px) | {px, pct} | {fn, args}. */
export function computeLength(ast, c) {
  const v = evalLen(ast, c);
  return v === null ? null : simplify(v);
}

const simplify = v => v.fn ? v : v.pct ? { px: v.px, pct: v.pct } : v.px;

function evalLen(a, c) {
  if (a.fn) {
    const args = a.args.map(x => evalLen(x, c));
    if (args.includes(null)) return null;
    if (args.every(x => !x.fn && !x.pct)) return { px: applyFn(a.fn, args.map(x => x.px)), pct: 0 };
    return { fn: a.fn, args };
  }
  if (a.op) {
    const x = evalLen(a.a, c), y = evalLen(a.b, c);
    if (!x || !y) return null;
    if (x.fn || y.fn) return { fn: a.op, args: [x, y] };
    if (a.op === '+') return { px: x.px + y.px, pct: x.pct + y.pct };
    if (a.op === '-') return { px: x.px - y.px, pct: x.pct - y.pct };
    if (a.op === '*') { const [k, l] = y.num ? [y.px, x] : [x.px, y]; return { px: l.px * k, pct: l.pct * k, num: x.num && y.num }; }
    return y.px ? { px: x.px / y.px, pct: x.pct / y.px, num: x.num } : null;
  }
  const { n, u } = a;
  if (u === '') return { px: n, pct: 0, num: true };
  if (u === '%') return { px: 0, pct: n };
  if (ABS[u]) return { px: n * ABS[u], pct: 0 };
  const v = /^[sld]?v(\w+)$/.exec(u);
  let k;
  if (v) k = { w: c.vw, i: c.vw, h: c.vh, b: c.vh, min: Math.min(c.vw, c.vh), max: Math.max(c.vw, c.vh) }[v[1]] / 100;
  else k = { em: c.em, rem: c.rem, ex: c.em * 0.5, ch: c.em * 0.5, lh: c.em * 1.2, rlh: c.rem * 1.2 }[u];
  return k === undefined ? null : { px: n * k, pct: 0 };
}

function applyFn(fn, v) {
  switch (fn) {
    case 'min': return Math.min(...v);
    case 'max': return Math.max(...v);
    case 'clamp': return Math.max(v[0], Math.min(v[1], v[2]));
    case '+': return v[0] + v[1];
    case '-': return v[0] - v[1];
    case '*': return v[0] * v[1];
    case '/': return v[1] ? v[0] / v[1] : 0;
  }
}

/** Verwendeter Wert; Prozent gegen `base`. Nicht-Längen (auto …) ergeben `fallback`. */
export function resolve(v, base, fallback = 0) {
  if (typeof v === 'number') return v;
  if (v === null || typeof v !== 'object') return fallback;
  if (v.fn) return applyFn(v.fn, v.args.map(x => resolve(x.fn ? x : simplify(x), base)));
  if (base === null || base === undefined) return fallback;
  return v.px + v.pct * base / 100;
}

// ---------- Farben ----------
const NAMES = 'aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 rebeccapurple 663399 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32 canvas ffffff canvastext 000000 buttonface efefef buttontext 000000 linktext 0000ee field ffffff fieldtext 000000 graytext 808080'.split(' ');
const NAMED = new Map();
for (let i = 0; i < NAMES.length; i += 2) NAMED.set(NAMES[i], '#' + NAMES[i + 1]);

const colorCache = new Map();
export const TRANSPARENT = 'rgba(0, 0, 0, 0)';

/** -> kanonisches rgb()/rgba(), 'currentcolor' oder null (ungültig). */
export function parseColor(s) {
  let r = colorCache.get(s);
  if (r === undefined) {
    r = color(s.trim().toLowerCase());
    if (colorCache.size > 5000) colorCache.clear();
    colorCache.set(s, r);
  }
  return r;
}

const fmt = (r, g, b, a = 1) => {
  [r, g, b] = [r, g, b].map(x => Math.round(Math.max(0, Math.min(255, x))));
  if ([r, g, b, a].some(Number.isNaN)) return null;
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${+Math.max(0, a).toFixed(3)})`;
};

function color(s) {
  if (s === 'transparent') return TRANSPARENT;
  if (s === 'currentcolor') return s;
  if (NAMED.has(s)) s = NAMED.get(s);
  if (s[0] === '#') {
    let h = s.slice(1);
    if (!/^[0-9a-f]+$/.test(h)) return null;
    if (h.length === 3 || h.length === 4) h = [...h].map(c => c + c).join('');
    if (h.length !== 6 && h.length !== 8) return null;
    const v = h.match(/../g).map(x => parseInt(x, 16));
    return fmt(v[0], v[1], v[2], v.length > 3 ? v[3] / 255 : 1);
  }
  const m = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(s);
  if (!m) return null;
  const p = m[2].split(/[\s,/]+/).filter(Boolean);
  if (p.length < 3 || p.length > 4) return null;
  const frac = x => x === 'none' ? 0 : x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x);
  const a = p[3] === undefined ? 1 : frac(p[3]);
  if (m[1][0] === 'r') {
    const ch = x => x.endsWith('%') ? parseFloat(x) * 2.55 : x === 'none' ? 0 : parseFloat(x);
    return fmt(ch(p[0]), ch(p[1]), ch(p[2]), a);
  }
  const h = ((parseFloat(p[0]) * (p[0].endsWith('turn') ? 360 : 1)) % 360 + 360) % 360;
  const pc = x => Math.max(0, Math.min(1, parseFloat(x) / 100));
  const S = pc(p[1]), L = pc(p[2]), k = n => (n + h / 30) % 12;
  const f = n => 255 * (L - S * Math.min(L, 1 - L) * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return fmt(f(0), f(8), f(4), a);
}

// ---------- Kurzschreibweisen ----------
/** An Leerzeichen trennen, Klammern bleiben zusammen. */
export const words = s => splitTop(s.replace(/\s+/g, ' ').trim(), ' ').filter(Boolean);

const SIDES = ['top', 'right', 'bottom', 'left'];
const STYLES = new Set(['none', 'hidden', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset']);
const WIDTHS = { thin: '1px', medium: '3px', thick: '5px' };
const isLen = v => parseLength(v) !== null;
const lenOr = (...kw) => v => isLen(v) || kw.includes(v);

const SIZING = lenOr('auto', 'none', 'min-content', 'max-content', 'fit-content');
const DISPLAY = new Set(['none', 'block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'table', 'inline-table', 'table-row', 'table-cell', 'table-row-group', 'table-header-group', 'table-footer-group', 'table-caption', 'table-column', 'table-column-group', 'list-item', 'contents', 'flow-root', '-webkit-box', '-webkit-flex', '-webkit-inline-box']);
const oneOf = (...k) => v => k.includes(v);
const VALID = {
  display: v => DISPLAY.has(v),
  position: oneOf('static', 'relative', 'absolute', 'fixed', 'sticky'),
  float: oneOf('none', 'left', 'right', 'inline-start', 'inline-end'),
  width: SIZING, height: SIZING, 'min-width': SIZING, 'min-height': SIZING, 'max-width': SIZING, 'max-height': SIZING,
  'font-size': v => isLen(v) || v in FONT_SIZES || v === 'smaller' || v === 'larger',
  'line-height': lenOr('normal'),
  'letter-spacing': lenOr('normal'), 'text-indent': isLen,
  opacity: isLen, 'z-index': v => v === 'auto' || /^[+-]?\d+$/.test(v),
  'flex-grow': isLen, 'flex-shrink': isLen, 'flex-basis': SIZING,
  'row-gap': lenOr('normal'), 'column-gap': lenOr('normal'),
};
for (const s of SIDES) {
  VALID['margin-' + s] = VALID[s] = lenOr('auto');
  VALID['padding-' + s] = isLen;
  VALID[`border-${s}-width`] = isLen;
  VALID[`border-${s}-style`] = v => STYLES.has(v);
}
for (const c of ['color', 'background-color', 'outline-color', 'text-decoration-color', ...SIDES.map(s => `border-${s}-color`)]) VALID[c] = v => parseColor(v) !== null;

export const FONT_SIZES = { 'xx-small': 9, 'x-small': 10, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32, 'xxx-large': 48 };

const LOGICAL = {
  'margin-inline-start': 'margin-left', 'margin-inline-end': 'margin-right', 'margin-block-start': 'margin-top', 'margin-block-end': 'margin-bottom',
  'padding-inline-start': 'padding-left', 'padding-inline-end': 'padding-right', 'padding-block-start': 'padding-top', 'padding-block-end': 'padding-bottom',
  'inline-size': 'width', 'block-size': 'height', 'max-inline-size': 'max-width', 'min-inline-size': 'min-width', 'min-block-size': 'min-height', 'max-block-size': 'max-height',
  'inset-inline-start': 'left', 'inset-inline-end': 'right', 'inset-block-start': 'top', 'inset-block-end': 'bottom',
  'border-inline-start': 'border-left', 'border-inline-end': 'border-right', 'border-block-start': 'border-top', 'border-block-end': 'border-bottom',
  'grid-gap': 'gap', 'grid-row-gap': 'row-gap', 'grid-column-gap': 'column-gap', 'word-wrap': 'overflow-wrap',
  '-webkit-box-sizing': 'box-sizing', '-moz-box-sizing': 'box-sizing', '-webkit-border-radius': 'border-radius', '-webkit-transform': 'transform', '-webkit-flex': 'flex',
  '-webkit-mask-image': 'mask-image', '-webkit-mask-size': 'mask-size', '-webkit-mask-position': 'mask-position', '-webkit-mask-repeat': 'mask-repeat', '-webkit-mask': 'mask',
};
const PAIRS = {
  'margin-inline': ['margin-left', 'margin-right'], 'margin-block': ['margin-top', 'margin-bottom'],
  'padding-inline': ['padding-left', 'padding-right'], 'padding-block': ['padding-top', 'padding-bottom'],
  'inset-inline': ['left', 'right'], 'inset-block': ['top', 'bottom'],
  gap: ['row-gap', 'column-gap'], overflow: ['overflow-x', 'overflow-y'], 'place-items': ['align-items', 'justify-items'],
  'place-content': ['align-content', 'justify-content'], 'place-self': ['align-self', 'justify-self'],
};
const SHORTHANDS = new Set(['margin', 'padding', 'inset', 'border', 'border-width', 'border-style', 'border-color', 'border-radius', 'background', 'mask', 'font', 'flex', 'flex-flow', 'list-style', 'text-decoration', 'outline', 'grid-column', 'grid-row', 'grid-area', 'grid-template', ...SIDES.map(s => 'border-' + s), ...Object.keys(PAIRS)]);

const four = v => { const w = words(v); return w.length > 4 ? null : [w[0], w[1] ?? w[0], w[2] ?? w[0], w[3] ?? w[1] ?? w[0]]; };

function borderParts(v) {
  let w = '3px', s = 'none', c = 'currentcolor';
  for (const x of words(v)) {
    if (STYLES.has(x.toLowerCase())) s = x.toLowerCase();
    else if (WIDTHS[x] || isLen(x)) w = WIDTHS[x] || x;
    else if (parseColor(x)) c = x;
    else return null;
  }
  return { width: w, style: s, color: c };
}

/** Kurzform -> Langformen. Ungültige Werte liefern nichts. */
export function* expandDeclaration(name, value) {
  name = LOGICAL[name] || (name === '-webkit-background-clip' ? 'background-clip' : name);
  if (name.startsWith('--') || /\bvar\(/i.test(value)) { yield [name, value]; return; }
  if (!SHORTHANDS.has(name)) { yield* longhand(name, value); return; }

  if (PAIRS[name]) {
    const w = words(value);
    yield* longhand(PAIRS[name][0], w[0]);
    yield* longhand(PAIRS[name][1], w[1] ?? w[0]);
    return;
  }
  const global = GLOBAL.has(value.toLowerCase());
  let m;
  if (name === 'margin' || name === 'padding' || name === 'inset') {
    const f = four(value);
    if (f) for (let i = 0; i < 4; i++) yield* longhand(name === 'inset' ? SIDES[i] : `${name}-${SIDES[i]}`, f[i]);
  } else if ((m = /^border-(width|style|color)$/.exec(name))) {
    const f = four(value);
    if (f) for (let i = 0; i < 4; i++) yield* longhand(`border-${SIDES[i]}-${m[1]}`, f[i]);
  } else if (name === 'border' || (m = /^border-(top|right|bottom|left)$/.exec(name))) {
    const b = global ? { width: value, style: value, color: value } : borderParts(value);
    if (b) for (const s of name === 'border' ? SIDES : [m[1]]) for (const k in b) yield* longhand(`border-${s}-${k}`, b[k]);
  } else if (name === 'outline') {
    const b = global ? { width: '0px', style: 'none', color: 'currentcolor' } : borderParts(value.replace(/\bauto\b/, 'solid'));
    if (b) for (const k in b) yield ['outline-' + k, b[k]];
  } else if (name === 'border-radius') {
    const f = four(value.split('/')[0]);
    if (f) for (const [i, c] of ['top-left', 'top-right', 'bottom-right', 'bottom-left'].entries()) if (global || isLen(f[i])) yield [`border-${c}-radius`, f[i]];
  } else if (name === 'background') { yield* background(value, global); yield ['background-clip', /\btext\b/i.test(value.replace(/\([^()]*\)/g, '')) ? 'text' : 'border-box']; }
  else if (name === 'mask') {
    for (const [n, v] of background(value, global)) if (n !== 'background-color') yield [n.replace('background', 'mask'), v];
  } else if (name === 'font') yield* font(value, global);
  else if (name === 'flex') {
    let g = '1', s = '1', b = '0px', n = 0;
    if (value === 'none') { g = s = '0'; b = 'auto'; }
    else if (value === 'auto') b = 'auto';
    else if (global) { g = '0'; b = 'auto'; }
    else for (const x of words(value)) {
      if (/^[\d.]+$/.test(x) && n < 2) { if (n++) s = x; else g = x; } else b = x;
    }
    yield ['flex-grow', g]; yield ['flex-shrink', s]; yield* longhand('flex-basis', b);
  } else if (name === 'flex-flow') {
    for (const x of words(value)) yield [/wrap/.test(x) ? 'flex-wrap' : 'flex-direction', x];
  } else if (name === 'list-style') {
    for (const x of words(value)) {
      if (x === 'inside' || x === 'outside') yield ['list-style-position', x];
      else if (!x.startsWith('url(')) yield ['list-style-type', x];
    }
  } else if (name === 'text-decoration') {
    let line = [];
    for (const x of words(value)) {
      if (/^(underline|overline|line-through|none)$/.test(x) || global) line.push(x);
      else if (parseColor(x)) yield ['text-decoration-color', x];
    }
    if (line.length) yield ['text-decoration-line', line.join(' ')];
  } else if (name === 'grid-column' || name === 'grid-row') {
    const [a, b] = value.split('/').map(x => x.trim());
    yield [name + '-start', a]; yield [name + '-end', b ?? (/^[a-z_-]+$/i.test(a) && a !== 'auto' ? a : 'auto')];
  } else if (name === 'grid-area') {
    const p = value.split('/').map(x => x.trim());
    const d = p.length === 1 && !/^(auto|\d+)$/.test(p[0]) ? p[0] : 'auto';
    yield ['grid-row-start', p[0]]; yield ['grid-column-start', p[1] ?? d]; yield ['grid-row-end', p[2] ?? d]; yield ['grid-column-end', p[3] ?? d];
  } else if (name === 'grid-template') {
    const [r, c] = value.split('/').map(x => x.trim());
    if (/["']/.test(r)) {
      yield ['grid-template-areas', (r.match(/"[^"]*"|'[^']*'/g) || []).join(' ')];
      yield ['grid-template-rows', r.replace(/"[^"]*"|'[^']*'/g, ' ').trim() || 'auto'];
    } else yield ['grid-template-rows', r];
    if (c) yield ['grid-template-columns', c];
  }
}

function* longhand(name, value) {
  const low = value.toLowerCase();
  if (GLOBAL.has(low)) { yield [name, low]; return; }
  if (/^border-\w+-width$/.test(name) && WIDTHS[low]) value = WIDTHS[low];
  const ok = VALID[name];
  if (ok) {
    if (!ok(low)) return;
    yield [name, low];
    return;
  }
  yield [name, value];
}

function* background(value, global) {
  const layers = splitTop(value, ',');
  // Nur die oberste Ebene mit Bild wird gezeichnet, die Farbe steht in der letzten Ebene.
  const r = { image: 'none', repeat: 'repeat', color: TRANSPARENT, position: '0% 0%', size: 'auto' };
  if (!global) for (const [i, layer] of layers.entries()) {
    const pos = [];
    let slash = false;
    const size = [];
    const first = r.image === 'none';
    for (const x of words(layer.replace(/\/(?![^(]*\))/g, ' / '))) {
      const l = x.toLowerCase();
      if (l === '/') slash = true;
      else if (/^(url|[\w-]*gradient|image-set)\(/.test(l)) { if (first) r.image = x; }
      else if (/^(no-repeat|repeat|repeat-x|repeat-y|space|round)$/.test(l)) { if (first) r.repeat = l; }
      else if (/^(scroll|fixed|local|border-box|padding-box|content-box|text|none)$/.test(l)) continue;
      else if (isLen(l) || /^(left|right|top|bottom|center|auto|cover|contain)$/.test(l)) (slash ? size : pos).push(l);
      else if (parseColor(l) && i === layers.length - 1) r.color = l;
      else return;
    }
    if (first && pos.length) r.position = pos.join(' ');
    if (first && size.length) r.size = size.join(' ');
  }
  for (const k in r) yield ['background-' + k, r[k]];
}

function* font(value, global) {
  if (global || /^(caption|icon|menu|message-box|small-caption|status-bar)$/.test(value)) return;
  const w = words(value.replace(/\s*\/\s*/g, '/'));
  const out = { 'font-style': 'normal', 'font-weight': '400', 'line-height': 'normal' };
  for (let i = 0; i < w.length; i++) {
    const x = w[i].toLowerCase();
    if (x === 'italic' || x === 'oblique') out['font-style'] = x;
    else if (/^(bold|bolder|lighter|[1-9]00)$/.test(x)) out['font-weight'] = x;
    else if (/^(normal|small-caps|(semi-|extra-|ultra-)?(condensed|expanded))$/.test(x)) continue;
    else {
      const [size, lh] = x.split('/');
      if (!VALID['font-size'](size) || i + 1 >= w.length) return;
      out['font-size'] = size;
      if (lh) out['line-height'] = lh;
      out['font-family'] = w.slice(i + 1).join(' ');
      break;
    }
  }
  if (out['font-size']) for (const k in out) yield [k, out[k]];
}
