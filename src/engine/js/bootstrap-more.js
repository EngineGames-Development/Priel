// Weitere Web-APIs für die Sandbox. Wird in bootstrap.js eingesetzt und läuft in derselben Umgebung.

/** Vor den Knotenklassen: Fehler, eigene Elemente, Beobachtung von DOM-Änderungen. */
export const EARLY = String.raw`
const SVG_NS = 'http://www.w3.org/2000/svg', XHTML_NS = 'http://www.w3.org/1999/xhtml';
const CODES = { IndexSizeError: 1, HierarchyRequestError: 3, InvalidCharacterError: 5, NotFoundError: 8, NotSupportedError: 9, InvalidStateError: 11, SyntaxError: 12, SecurityError: 18, NetworkError: 19, AbortError: 20, QuotaExceededError: 22, TimeoutError: 23 };
class DOMException extends Error { constructor(m = '', n = 'Error') { super(m); Object.defineProperty(this, 'name', { value: n, configurable: true }); Object.defineProperty(this, 'code', { value: CODES[n] || 0, configurable: true, writable: true }); } }
// Zwischengespeicherte Hilfsobjekte je Knoten, ohne feste Eigenschaften am Element (Proxys würden daran scheitern).
const owned = new WeakMap();
const own = (el, k, make) => { let o = owned.get(el); if (!o) owned.set(el, o = {}); return o[k] ??= make(el); };
class Attr { constructor(n, v, e) { this.name = this.localName = this.nodeName = n; this._v = v; this.ownerElement = e; this.specified = true; this.namespaceURI = null; this.prefix = null; this.nodeType = 2; } get value() { return this._v; } set value(v) { this._v = String(v); this.ownerElement?.setAttribute(this.name, v); } get nodeValue() { return this._v; } get textContent() { return this._v; } }

// ---- Eigene Elemente ----
const CE = Symbol('eigenes Element'), registry = new Map(), byClass = new Map(), waiting = new Map();
const customs = n => { const l = J(h('customs', n._)); l.shift(); return l.map(wrap); };
function upgrade(el) {
  if (el[CE]) return;
  const d = registry.get(el._t) ?? registry.get(el.getAttribute('is'));
  if (!d || d.tag !== el._t) return;
  el[CE] = { d, on: false };
  d.stack.push(el);
  try { Reflect.construct(d.C, []); } catch (e) { el[CE].failed = true; report(e); } finally { d.stack.pop(); }
  h('defined', el._, d.tag === d.name ? '' : d.name);
  if (el[CE].failed) return;
  if (d.attrs.size && d.changed) for (const [k, v] of J(h('attrs', el._))) if (d.attrs.has(k)) call(el, d.changed, k, null, v, null);
}
const call = (el, f, ...a) => { try { f.apply(el, a); } catch (e) { report(e); } };
/** connectedCallback und disconnectedCallback nachholen. */
function settle(els) {
  for (const el of els) {
    if (!el[CE]) { if (!el.isConnected) continue; upgrade(el); }
    const c = el[CE];
    if (!c || c.failed) continue;
    const on = el.isConnected;
    if (on === c.on) continue;
    c.on = on;
    const f = on ? c.d.connected : c.d.disconnected;
    if (f) call(el, f);
  }
}
class CustomElementRegistry {
  define(name, C, o) {
    name = String(name);
    if (!/^[a-z][^\sA-Z]*-[^\sA-Z]*$/.test(name)) throw new DOMException('Ungültiger Name: ' + name, 'SyntaxError');
    if (registry.has(name) || byClass.has(C)) throw new DOMException(name + ' ist schon vergeben', 'NotSupportedError');
    const p = C.prototype, d = { name, tag: o?.extends?.toLowerCase() ?? name, C, stack: [], connected: p.connectedCallback, disconnected: p.disconnectedCallback, changed: p.attributeChangedCallback };
    d.attrs = new Set(d.changed ? [...(C.observedAttributes ?? [])].map(a => String(a).toLowerCase()) : []);
    registry.set(name, d); byClass.set(C, d);
    settle([...document.querySelectorAll(d.tag === name ? name : d.tag + '[is="' + name + '"]'), ...customs(document).filter(e => e._t === d.tag)].filter((e, i, l) => l.indexOf(e) === i));
    waiting.get(name)?.ok(C); waiting.delete(name);
  }
  get(n) { return registry.get(n)?.C; } getName(C) { return byClass.get(C)?.name ?? null; } upgrade(r) { for (const e of customs(r)) upgrade(e); }
  whenDefined(n) { const C = this.get(n); if (C) return Promise.resolve(C); let w = waiting.get(n); if (!w) { w = {}; w.p = new Promise(ok => { w.ok = ok; }); waiting.set(n, w); } return w.p; }
}
const customElements = new CustomElementRegistry();

// ---- DOM-Änderungen ----
const watchers = new Set();
let due = false;
function mutated(r) {
  for (const w of watchers) for (const { target, o } of w._t) {
    if (r.type === 'childList' ? !o.childList : r.type === 'attributes' ? !o.attributes || (o.attributeFilter && !o.attributeFilter.includes(r.attributeName)) : !o.characterData) continue;
    if (target !== r.target && !(o.subtree && (h('contains', target._, r.target._) || r.removedNodes?.some(n => n === target)))) continue;
    w._q.push({ addedNodes: nodeList([]), removedNodes: nodeList([]), previousSibling: null, nextSibling: null, attributeName: null, attributeNamespace: null, ...r, oldValue: (r.type === 'attributes' ? o.attributeOldValue : o.characterDataOldValue) ? r.old : null });
    if (!due) { due = true; Promise.resolve().then(() => { due = false; for (const x of [...watchers]) if (x._q.length) try { x._f(x.takeRecords(), x); } catch (e) { report(e); } }); }
    break;
  }
}
class MutationObserver {
  constructor(f) { this._f = f; this._t = []; this._q = []; }
  observe(target, o = {}) {
    o = { ...o };
    if (o.attributes === undefined && (o.attributeOldValue || o.attributeFilter)) o.attributes = true;
    if (o.characterData === undefined && o.characterDataOldValue) o.characterData = true;
    if (!(target instanceof Node) || !(o.childList || o.attributes || o.characterData)) throw new TypeError('MutationObserver.observe: ungültige Argumente');
    this._t = this._t.filter(t => t.target !== target); this._t.push({ target, o }); watchers.add(this);
  }
  disconnect() { this._t = []; this._q = []; watchers.delete(this); }
  takeRecords() { const q = this._q; this._q = []; return q; }
}
/** Kinder eines Knotens ändern (innerHTML, textContent …) und melden. keep: vorhandene Kinder bleiben. */
function changing(el, f, keep) {
  const watch = watchers.size, ce = registry.size;
  if (!watch && !ce) { f(); return; }
  const was = watch ? [...el.childNodes] : null, gone = ce && !keep ? customs(el).filter(e => e !== el) : [];
  f();
  if (ce) settle([...gone, ...customs(el).filter(e => e !== el)]);
  if (!watch) return;
  const now = [...el.childNodes], added = now.filter(n => !was.includes(n)), removed = was.filter(n => !now.includes(n));
  if (added.length || removed.length) mutated({ type: 'childList', target: el, addedNodes: nodeList(added), removedNodes: nodeList(removed), previousSibling: added[0]?.previousSibling ?? null, nextSibling: added.at(-1)?.nextSibling ?? null });
}
function detach(n) {
  const p = watchers.size ? n.parentNode : null, was = p && [n.previousSibling, n.nextSibling], kids = registry.size ? customs(n) : null;
  if (p) mutated({ type: 'childList', target: p, removedNodes: nodeList([n]), previousSibling: was[0], nextSibling: was[1] });
  h('remove', n._);
  if (kids) settle(kids);
}
function setData(n, v) { const old = watchers.size ? h('text', n._) : null; h('setText', n._, v); if (watchers.size) mutated({ type: 'characterData', target: n, old }); }
function setAttr(el, n, v) {
  const c = el[CE], seen = c && !c.failed && c.d.changed && c.d.attrs.has(n), old = watchers.size || seen ? h('attr', el._, n) : null;
  h('setAttr', el._, n, v);
  if (watchers.size) mutated({ type: 'attributes', target: el, attributeName: n, old });
  if (seen) call(el, c.d.changed, n, old, v, null);
}

// ---- Stylesheets aus Skripten ----
class CSSRule { constructor(t, s) { this.cssText = t; this.parentStyleSheet = s; this.parentRule = null; } get type() { return this.cssText[0] !== '@' ? 1 : /^@media/.test(this.cssText) ? 4 : /^@font-face/.test(this.cssText) ? 5 : /^@(-\w+-)?keyframes/.test(this.cssText) ? 7 : 0; } get cssRules() { return []; } }
class CSSStyleRule extends CSSRule { get selectorText() { return this.cssText.split('{')[0].trim(); } get style() { const d = document.createElement('i'); d.setAttribute('style', this.cssText.slice(this.cssText.indexOf('{') + 1, -1)); return d.style; } }
class StyleSheet { get type() { return 'text/css'; } get parentStyleSheet() { return null; } get title() { return null; } }
class CSSStyleSheet extends StyleSheet {
  constructor(o) { super(); this._i = typeof o === 'number' ? o : h('sheet'); this.ownerNode = null; this.disabled = false; this.href = null; this.media = { mediaText: '', length: 0 }; }
  get cssRules() { return J(h('rules', this._i)).map(t => t[0] === '@' ? new CSSRule(t, this) : new CSSStyleRule(t, this)); } get rules() { return this.cssRules; }
  insertRule(t, i = 0) { return h('ruleInsert', this._i, String(t), i); } deleteRule(i) { h('ruleDelete', this._i, i); } addRule(s, t, i) { this.insertRule(s + '{' + t + '}', i ?? this.cssRules.length); return -1; } removeRule(i) { this.deleteRule(i); }
  replaceSync(t) { h('ruleReplace', this._i, String(t)); } replace(t) { this.replaceSync(t); return Promise.resolve(this); }
}
const sheetOf = el => { const s = new CSSStyleSheet(el._); s.ownerNode = el; s.href = el._t === 'link' ? el.href : null; return s; };
const adoptedLists = new WeakMap();
const send = (root, l) => h('adopt', root._, JSON.stringify(l.map(s => s._i)));
function adopt(root, v) { const l = [...v]; for (const k of ['push', 'splice', 'pop', 'shift', 'unshift']) Object.defineProperty(l, k, { value(...a) { const r = Array.prototype[k].apply(l, a); send(root, l); return r; } }); adoptedLists.set(root, l); send(root, l); }
const adopted = root => { if (!adoptedLists.has(root)) adopt(root, []); return adoptedLists.get(root); };
`;

/** Zwischen Elementklassen und Tag-Tabelle: Zeichenfläche und Rahmen. */
export const CANVAS = String.raw`
// Zeichenbefehle werden gesammelt und am Ende des Skripts in einem Rutsch übergeben.
let drawing = [];
const flushDrawing = () => { if (drawing.length) { const d = drawing; drawing = []; h('canvas', JSON.stringify(d)); } };
const record = c => { if (!drawing.length) Promise.resolve().then(flushDrawing).catch(report); drawing.push(c); if (drawing.length > 4000) flushDrawing(); };
class CanvasGradient { constructor(k, a) { this._j = { g: [k, a, []] }; } addColorStop(at, c) { this._j = { g: [this._j.g[0], this._j.g[1], [...this._j.g[2], [+at, String(c)]]] }; } }
class CanvasPattern { constructor(n, rep) { this._j = { img: { n: n._ }, rep: rep || 'repeat' }; } setTransform() {} }
class Path2D { constructor(p) { this.p = p instanceof Path2D ? [...p.p] : p ? [['svg', String(p)]] : []; } addPath(p, m) { this.p.push(['add', { p: p.p }, m ? { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f } : null]); } }
class ImageData { constructor(a, b, c) { if (typeof a === 'number') { this.width = a; this.height = b; this.data = new Uint8ClampedArray(a * b * 4); } else { this.data = a; this.width = b; this.height = c ?? a.length / 4 / b; } this.colorSpace = 'srgb'; } }
class TextMetrics { constructor(w, a, d) { this.width = w; this.actualBoundingBoxLeft = 0; this.actualBoundingBoxRight = w; this.fontBoundingBoxAscent = a; this.fontBoundingBoxDescent = d; this.actualBoundingBoxAscent = a * 0.8; this.actualBoundingBoxDescent = d * 0.8; } }
const CTX = { fillStyle: '#000000', strokeStyle: '#000000', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', miterLimit: 10, lineDashOffset: 0, font: '10px sans-serif', textAlign: 'start', textBaseline: 'alphabetic', direction: 'ltr', letterSpacing: '0px', wordSpacing: '0px', fontKerning: 'auto', globalAlpha: 1, globalCompositeOperation: 'source-over', shadowColor: 'rgba(0, 0, 0, 0)', shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0, imageSmoothingEnabled: true, imageSmoothingQuality: 'low', filter: 'none' };
class DOMMatrix {
  constructor(i) { let v = [1, 0, 0, 1, 0, 0]; if (Array.isArray(i) || ArrayBuffer.isView(i)) v = i.length === 16 ? [i[0], i[1], i[4], i[5], i[12], i[13]] : [...i]; else if (i && typeof i === 'object') v = [i.a, i.b, i.c, i.d, i.e, i.f]; else if (typeof i === 'string') { const m = /matrix\(([^)]+)\)/.exec(i); if (m) v = m[1].split(',').map(Number); } [this.a, this.b, this.c, this.d, this.e, this.f] = v; this.is2D = true; }
  get m11() { return this.a; } get m12() { return this.b; } get m21() { return this.c; } get m22() { return this.d; } get m41() { return this.e; } get m42() { return this.f; } get isIdentity() { return this.a === 1 && !this.b && !this.c && this.d === 1 && !this.e && !this.f; }
  multiply(o) { const t = this; return new DOMMatrix([t.a * o.a + t.c * o.b, t.b * o.a + t.d * o.b, t.a * o.c + t.c * o.d, t.b * o.c + t.d * o.d, t.a * o.e + t.c * o.f + t.e, t.b * o.e + t.d * o.f + t.f]); }
  translate(x, y = 0) { return this.multiply({ a: 1, b: 0, c: 0, d: 1, e: x, f: y }); } scale(x, y = x) { return this.multiply({ a: x, b: 0, c: 0, d: y, e: 0, f: 0 }); } rotate(g) { const r = g * Math.PI / 180, c = Math.cos(r), s = Math.sin(r); return this.multiply({ a: c, b: s, c: -s, d: c, e: 0, f: 0 }); }
  inverse() { const { a, b, c, d, e, f } = this, k = a * d - b * c; return k ? new DOMMatrix([d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]) : new DOMMatrix([NaN, NaN, NaN, NaN, NaN, NaN]); }
  transformPoint(p) { return new DOMPoint(this.a * p.x + this.c * p.y + this.e, this.b * p.x + this.d * p.y + this.f); } toString() { return 'matrix(' + [this.a, this.b, this.c, this.d, this.e, this.f].join(', ') + ')'; }
}
class DOMPoint { constructor(x = 0, y = 0, z = 0, w = 1) { this.x = x; this.y = y; this.z = z; this.w = w; } matrixTransform(m) { return new DOMMatrix(m).transformPoint(this); } static fromPoint(p) { return new DOMPoint(p.x, p.y, p.z, p.w); } }
class CanvasRenderingContext2D {
  constructor(c) { this.canvas = c; this._s = { ...CTX, m: new DOMMatrix(), dash: [] }; this._k = []; }
  _reset() { this._s = { ...CTX, m: new DOMMatrix(), dash: [] }; this._k = []; }
  _r(...c) { while (c.length && c.at(-1) === undefined) c.pop(); record([this.canvas._, ...c]); }
  save() { this._k.push({ ...this._s }); this._r('save'); } restore() { const s = this._k.pop(); if (s) this._s = s; this._r('restore'); } reset() { this._reset(); this._r('reset'); }
  scale(x, y) { this._s.m = this._s.m.scale(x, y); this._r('scale', x, y); } rotate(a) { this._s.m = this._s.m.rotate(a * 180 / Math.PI); this._r('rotate', a); } translate(x, y) { this._s.m = this._s.m.translate(x, y); this._r('translate', x, y); }
  transform(...m) { this._s.m = this._s.m.multiply(new DOMMatrix(m)); this._r('transform', ...m); } setTransform(a, ...m) { const x = new DOMMatrix(typeof a === 'object' ? a : [a, ...m]); this._s.m = x; this._r('setTransform', x.a, x.b, x.c, x.d, x.e, x.f); } resetTransform() { this.setTransform(1, 0, 0, 1, 0, 0); } getTransform() { return new DOMMatrix(this._s.m); }
  setLineDash(l) { this._s.dash = [...l]; this._r('setLineDash', this._s.dash); } getLineDash() { return [...this._s.dash]; }
  createLinearGradient(...a) { return new CanvasGradient('linear', a); } createRadialGradient(...a) { return new CanvasGradient('radial', a); } createConicGradient(...a) { return new CanvasGradient('conic', a); } createPattern(i, r) { return i?._ ? new CanvasPattern(i, r) : null; }
  drawImage(i, ...a) { if (i?._bitmap) i = i._bitmap; if (!(i instanceof HTMLElement)) throw new TypeError('drawImage: kein Bild'); this._r('drawImage', { n: i._ }, ...a); }
  fillText(t, ...a) { this._r('fillText', String(t), ...a); } strokeText(t, ...a) { this._r('strokeText', String(t), ...a); }
  measureText(t) { return new TextMetrics(...J(h('textSize', this._s.font, String(t)))); }
  getImageData(x, y, w, k) { flushDrawing(); return new ImageData(new Uint8ClampedArray(h('getImage', this.canvas._, x | 0, y | 0, w | 0, k | 0) ?? w * k * 4), w | 0, k | 0); }
  createImageData(w, k) { return typeof w === 'object' ? new ImageData(w.width, w.height) : new ImageData(Math.abs(w), Math.abs(k)); }
  putImageData(d, x, y) { flushDrawing(); const b = d.data; h('putImage', this.canvas._, b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer, d.width, d.height, x | 0, y | 0); }
  isPointInPath(p, x, y, r) { flushDrawing(); return p instanceof Path2D ? h('canvasHit', this.canvas._, 'fill', JSON.stringify({ p: p.p }), x, y, r ?? null) : h('canvasHit', this.canvas._, 'fill', null, p, x, y ?? null); }
  isPointInStroke(p, x, y) { flushDrawing(); return p instanceof Path2D ? h('canvasHit', this.canvas._, 'stroke', JSON.stringify({ p: p.p }), x, y, null) : h('canvasHit', this.canvas._, 'stroke', null, p, x, null); }
  getContextAttributes() { return { alpha: true, colorSpace: 'srgb', desynchronized: false, willReadFrequently: false }; } isContextLost() { return false; } drawFocusIfNeeded() {}
}
for (const k in CTX) Object.defineProperty(CanvasRenderingContext2D.prototype, k, { configurable: true, enumerable: true, get() { return this._s[k]; }, set(v) { if (typeof CTX[k] === 'number' && !Number.isFinite(v = +v)) return; if (typeof v === 'string' && v === this._s[k]) return; this._s[k] = v; this._r('=' + k, v?._j ?? v); } });
for (const k of ['clearRect', 'fillRect', 'strokeRect', 'beginPath', 'closePath', 'moveTo', 'lineTo', 'bezierCurveTo', 'quadraticCurveTo', 'arc', 'arcTo', 'ellipse', 'rect', 'roundRect']) {
  def(CanvasRenderingContext2D.prototype, { [k](...a) { this._r(k, ...a); } });
  if (!/Rect$|begin/.test(k) || k === 'roundRect') def(Path2D.prototype, { [k](...a) { this.p.push([k, ...a]); } });
}
for (const k of ['fill', 'stroke', 'clip']) def(CanvasRenderingContext2D.prototype, { [k](p, r) { p instanceof Path2D ? this._r(k, { p: p.p }, ...(r ? [r] : [])) : this._r(k, ...(p ? [p] : [])); } });
class HTMLCanvasElement extends HTMLElement {
  get width() { const v = parseInt(this.getAttribute('width')); return v >= 0 ? v : 300; } set width(v) { flushDrawing(); this.setAttribute('width', Math.max(0, v | 0)); owned.get(this)?.ctx?._reset(); }
  get height() { const v = parseInt(this.getAttribute('height')); return v >= 0 ? v : 150; } set height(v) { flushDrawing(); this.setAttribute('height', Math.max(0, v | 0)); owned.get(this)?.ctx?._reset(); }
  getContext(t) { if (t !== '2d') { if (/webgl|webgpu/.test(t)) h('noGL', this._); return null; } return h('canvasOk', this._) ? own(this, 'ctx', c => new CanvasRenderingContext2D(c)) : null; }
  toDataURL(t, q) { flushDrawing(); return h('canvasURL', this._, t ?? null, q ?? null); }
  toBlob(f, t, q) { const u = this.toDataURL(t, q), b = new Blob([bytesOf64(u.split(',')[1])], { type: /^data:([^;,]+)/.exec(u)?.[1] }); setTimeout(() => f(b), 0); }
  captureStream() { throw new DOMException('captureStream', 'NotSupportedError'); } transferControlToOffscreen() { throw new DOMException('OffscreenCanvas', 'NotSupportedError'); }
}
const frameWindow = (id, live) => { const w = { postMessage: (d, o) => h('post', id, d, typeof o === 'object' ? o?.targetOrigin ?? '/' : o ?? '/'), closed: false, focus() {}, blur() {}, close() {}, addEventListener() {}, removeEventListener() {}, get length() { return 0; }, location: { replace() {}, get href() { throw new DOMException('Zugriff auf fremdes Fenster', 'SecurityError'); } }, get document() { throw new DOMException('Zugriff auf fremdes Fenster', 'SecurityError'); } }; w.window = w.self = w; w.postMessage = (d, o) => h('post', id, JSON.stringify(d === undefined ? null : d), String(typeof o === 'object' ? o?.targetOrigin ?? '/' : o ?? '/')); return w; };
class HTMLIFrameElement extends HTMLElement { get contentWindow() { return this.isConnected ? own(this, 'win', el => frameWindow(el._)) : null; } get contentDocument() { return null; } get sandbox() { return own(this, 'sandbox', el => new DOMTokenList(el, 'sandbox')); } get srcdoc() { return this.getAttribute('srcdoc') ?? ''; } set srcdoc(v) { this.setAttribute('srcdoc', v); } }
reflect(HTMLIFrameElement, ['src'], 'url'); reflect(HTMLIFrameElement, ['width', 'height', 'allow', 'loading', 'referrerPolicy']);
`;

/** Am Ende: alles Übrige. EXPORTS wird global sichtbar. */
export const MORE = String.raw`
class ShadowRoot extends DocumentFragment {
  get host() { return wrap(J(h('host', this._))[0]); } get mode() { return J(h('host', this._))[1]; } get delegatesFocus() { return false; } get slotAssignment() { return 'named'; }
  get innerHTML() { return h('html', this._, false); } set innerHTML(v) { changing(this, () => __names(J(h('setHtml', this._, String(v ?? ''))))); } setHTMLUnsafe(v) { this.innerHTML = v; }
  get adoptedStyleSheets() { return adopted(this); } set adoptedStyleSheets(v) { adopt(this, v); } get styleSheets() { return this.querySelectorAll('style').map(e => e.sheet); }
  get activeElement() { return wrap(h('active', this._)); } elementFromPoint(x, y) { return document.elementFromPoint(x, y); } getSelection() { return selection; }
}
class DocumentType extends Node { get name() { return 'html'; } get publicId() { return ''; } get systemId() { return ''; } get nodeName() { return 'html'; } }
class ProcessingInstruction extends CharacterData {}
class SVGAnimatedString {} class SVGAnimatedLength {} class SVGLength {}
class DOMRectReadOnly extends DOMRect {} def(DOMRect, { fromRect: r => new DOMRect(r?.x, r?.y, r?.width, r?.height) });

class DOMParser { parseFromString(t, type) { return wrap(h('parse', String(t).replace(/^\s*<\?xml[^>]*>/, ''), type !== 'text/html')); } }
class XMLSerializer { serializeToString(n) { return n.nodeType === 1 ? n.outerHTML : n.nodeType === 9 ? '<!DOCTYPE html>' + (n.documentElement?.outerHTML ?? '') : n.nodeType === 3 ? n.data : [...n.childNodes].map(c => this.serializeToString(c)).join(''); } }

// ---- Durchlaufen und Bereiche ----
const NodeFilter = { FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3, SHOW_ALL: 0xffffffff, SHOW_ELEMENT: 1, SHOW_ATTRIBUTE: 2, SHOW_TEXT: 4, SHOW_CDATA_SECTION: 8, SHOW_COMMENT: 128, SHOW_DOCUMENT: 256, SHOW_DOCUMENT_FRAGMENT: 1024 };
class TreeWalker {
  constructor(root, what = 0xffffffff, filter = null) { this.root = this.currentNode = root; this.whatToShow = what >>> 0; this.filter = filter; }
  _ok(n) { if (!((1 << (n.nodeType - 1)) & this.whatToShow)) return 3; const f = this.filter; return !f ? 1 : +(typeof f === 'function' ? f(n) : f.acceptNode(n)) || 3; }
  nextNode() { let n = this.currentNode, r = 1; for (;;) { let c = r !== 2 ? n.firstChild : null; while (!c) { if (n === this.root) return null; c = n.nextSibling; if (!c) { n = n.parentNode; if (!n) return null; } } n = c; r = this._ok(n); if (r === 1) return this.currentNode = n; } }
  previousNode() { let n = this.currentNode; while (n !== this.root) { let s = n.previousSibling; if (s) { while (s.lastChild) s = s.lastChild; n = s; } else { n = n.parentNode; if (!n) return null; } if (this._ok(n) === 1) return this.currentNode = n; if (n === this.root) return null; } return null; }
  parentNode() { let n = this.currentNode; while (n && n !== this.root) { n = n.parentNode; if (n && this._ok(n) === 1) return this.currentNode = n; } return null; }
  _child(first) { const go = p => { for (let c = first ? p.firstChild : p.lastChild; c; c = first ? c.nextSibling : c.previousSibling) { const r = this._ok(c); if (r === 1) return c; if (r === 3) { const d = go(c); if (d) return d; } } return null; }, n = go(this.currentNode); if (n) this.currentNode = n; return n; }
  firstChild() { return this._child(true); } lastChild() { return this._child(false); }
  _side(next) { for (let n = this.currentNode; n && n !== this.root; n = null) for (let c = next ? n.nextSibling : n.previousSibling; c; c = next ? c.nextSibling : c.previousSibling) if (this._ok(c) === 1) return this.currentNode = c; return null; }
  nextSibling() { return this._side(true); } previousSibling() { return this._side(false); }
}
class NodeIterator extends TreeWalker { constructor(...a) { super(...a); this._start = true; } get referenceNode() { return this.currentNode; } nextNode() { if (this._start) { this._start = false; if (this._ok(this.root) === 1) return this.root; } return super.nextNode(); } detach() {} }
const len = n => n.nodeType === 3 || n.nodeType === 8 ? n.data.length : n.childNodes.length, idx = n => [...n.parentNode.childNodes].indexOf(n);
class Range {
  constructor() { this.startContainer = this.endContainer = document; this.startOffset = this.endOffset = 0; }
  get collapsed() { return this.startContainer === this.endContainer && this.startOffset === this.endOffset; }
  get commonAncestorContainer() { let n = this.startContainer; while (n && !n.contains(this.endContainer)) n = n.parentNode; return n ?? document; }
  setStart(n, o) { this.startContainer = n; this.startOffset = o; if (!this.collapsed && this.compareBoundaryPoints(9) > 0) this.collapse(true); } setEnd(n, o) { this.endContainer = n; this.endOffset = o; if (!this.collapsed && this.compareBoundaryPoints(9) > 0) this.collapse(false); }
  setStartBefore(n) { this.setStart(n.parentNode, idx(n)); } setStartAfter(n) { this.setStart(n.parentNode, idx(n) + 1); } setEndBefore(n) { this.setEnd(n.parentNode, idx(n)); } setEndAfter(n) { this.setEnd(n.parentNode, idx(n) + 1); }
  selectNode(n) { const i = idx(n); this.startContainer = this.endContainer = n.parentNode; this.startOffset = i; this.endOffset = i + 1; } selectNodeContents(n) { this.startContainer = this.endContainer = n; this.startOffset = 0; this.endOffset = len(n); }
  collapse(start) { if (start) { this.endContainer = this.startContainer; this.endOffset = this.startOffset; } else { this.startContainer = this.endContainer; this.startOffset = this.endOffset; } }
  cloneRange() { return Object.assign(new Range(), this); } detach() {}
  compareBoundaryPoints(how, o) { const [a, i, b, j] = how === 9 ? [this.startContainer, this.startOffset, this.endContainer, this.endOffset] : [how === 0 || how === 3 ? this.startContainer : this.endContainer, how === 0 || how === 3 ? this.startOffset : this.endOffset, how === 0 || how === 1 ? o.startContainer : o.endContainer, how === 0 || how === 1 ? o.startOffset : o.endOffset]; if (a === b) return Math.sign(i - j); const c = a.compareDocumentPosition(b); if (c & 16) { let n = b; while (n.parentNode !== a) n = n.parentNode; return idx(n) < i ? 1 : -1; } if (c & 8) { let n = a; while (n.parentNode !== b) n = n.parentNode; return idx(n) < j ? -1 : 1; } return c & 4 ? -1 : 1; }
  _take(del) {
    const f = document.createDocumentFragment(), s = this.startContainer, e = this.endContainer, i = this.startOffset, j = this.endOffset;
    if (s === e && s.nodeType === 3) { f.append(s.data.slice(i, j)); if (del) s.data = s.data.slice(0, i) + s.data.slice(j); } else {
      const top = this.commonAncestorContainer;
      const part = n => { // Teil von n, der im Bereich liegt
        if (n.nodeType === 3) { const a = n === s ? i : 0, b = n === e ? j : n.data.length, t = document.createTextNode(n.data.slice(a, b)); if (del) n.data = n.data.slice(0, a) + n.data.slice(b); return t; }
        const has = x => n.contains(x), kids = [...n.childNodes], from = has(s) ? (n === s ? i : kids.findIndex(c => c.contains(s))) : 0, to = has(e) ? (n === e ? j : kids.findIndex(c => c.contains(e)) + 1) : kids.length;
        const out = n === top ? f : n.cloneNode(false);
        for (const c of kids.slice(from, to)) { if (c.contains(s) || c.contains(e)) out.append(part(c)); else out.append(del ? c : c.cloneNode(true)); }
        return out;
      };
      part(top);
    }
    if (del) this.collapse(true);
    return f;
  }
  cloneContents() { return this._take(false); } extractContents() { return this._take(true); } deleteContents() { this._take(true); }
  insertNode(n) { const s = this.startContainer; if (s.nodeType === 3) { const b = s.splitText(this.startOffset); b.parentNode.insertBefore(n, b); } else s.insertBefore(n, s.childNodes[this.startOffset] ?? null); }
  surroundContents(n) { n.append(this.extractContents()); this.insertNode(n); }
  toString() { return this.cloneContents().textContent; } get _el() { const n = this.startContainer; return n.nodeType === 3 ? n.parentElement : n.nodeType === 1 ? n.childNodes[this.startOffset]?.nodeType === 1 ? n.childNodes[this.startOffset] : n : document.body; }
  getBoundingClientRect() { return this._el?.getBoundingClientRect() ?? new DOMRect(); } getClientRects() { return this._el?.getClientRects() ?? []; }
  createContextualFragment(s) { const t = document.createElement('template'); t.innerHTML = s; const f = document.createDocumentFragment(); f.append(...t.content.childNodes); return f; }
  intersectsNode(n) { return n.contains(this.startContainer) || this.commonAncestorContainer.contains(n); } isPointInRange() { return false; } comparePoint() { return 0; }
}
Object.assign(Range, { START_TO_START: 0, START_TO_END: 1, END_TO_END: 2, END_TO_START: 3 });
class Selection {
  constructor() { this._r = null; } get rangeCount() { return this._r ? 1 : 0; } getRangeAt() { if (!this._r) throw new DOMException('keine Auswahl', 'IndexSizeError'); return this._r; } get isCollapsed() { return this._r ? this._r.collapsed : !h('selection'); } get type() { return this._r ? 'Range' : 'None'; }
  addRange(r) { this._r ??= r; } removeAllRanges() { this._r = null; } empty() { this._r = null; } removeRange() { this._r = null; } get anchorNode() { return this._r?.startContainer ?? null; } get anchorOffset() { return this._r?.startOffset ?? 0; } get focusNode() { return this._r?.endContainer ?? null; } get focusOffset() { return this._r?.endOffset ?? 0; }
  collapse(n, o = 0) { this._r = null; if (n) { const r = new Range(); r.setStart(n, o); r.collapse(true); this._r = r; } } setPosition(n, o) { this.collapse(n, o); } collapseToStart() { this._r?.collapse(true); } collapseToEnd() { this._r?.collapse(false); } selectAllChildren(n) { const r = new Range(); r.selectNodeContents(n); this._r = r; } setBaseAndExtent(a, i, b, j) { const r = new Range(); r.setStart(a, i); r.setEnd(b, j); this._r = r; } extend(n, o) { this._r?.setEnd(n, o); } containsNode() { return false; } deleteFromDocument() { this._r?.deleteContents(); } modify() {}
  toString() { return this._r ? this._r.toString() : h('selection'); }
}
const selection = new Selection();

// ---- Beobachter ----
const watching = new Set();
const watch = o => { o._t.size ? watching.add(o) : watching.delete(o); h('watch', watching.size > 0); };
class ResizeObserver {
  constructor(f) { this._f = f; this._t = new Map(); } observe(t) { this._t.set(t, null); watch(this); } unobserve(t) { this._t.delete(t); watch(this); } disconnect() { this._t.clear(); watch(this); }
  _check() { const l = []; for (const [t, was] of this._t) { const [w, k, x, y, bw, bh] = J(h('content2', t._)) ?? [0, 0, 0, 0, 0, 0], now = w + 'x' + k; if (now === was) continue; this._t.set(t, now); const d = devicePixelRatio; l.push({ target: t, contentRect: new DOMRect(x, y, w, k), contentBoxSize: [{ inlineSize: w, blockSize: k }], borderBoxSize: [{ inlineSize: bw, blockSize: bh }], devicePixelContentBoxSize: [{ inlineSize: Math.round(w * d), blockSize: Math.round(k * d) }] }); } if (l.length) this._f(l, this); }
}
class IntersectionObserverEntry { constructor(o) { Object.assign(this, o); } }
class IntersectionObserver {
  constructor(f, o = {}) { this._f = f; this._t = new Map(); this.root = o.root ?? null; this.rootMargin = o.rootMargin || '0px'; const t = o.threshold ?? 0; this.thresholds = [].concat(t); if (!this.thresholds.length) this.thresholds = [0]; const m = this.rootMargin.trim().split(/\s+/); this._m = [m[0], m[1] ?? m[0], m[2] ?? m[0], m[3] ?? m[1] ?? m[0]]; }
  observe(t) { if (!this._t.has(t)) this._t.set(t, null); watch(this); } unobserve(t) { this._t.delete(t); watch(this); } disconnect() { this._t.clear(); watch(this); } takeRecords() { return []; }
  _check() {
    const b = this.root && this.root !== document ? this.root.getBoundingClientRect() : new DOMRect(0, 0, innerWidth, innerHeight), px = (v, s) => /%$/.test(v) ? parseFloat(v) * s / 100 : parseFloat(v) || 0;
    const T = b.top - px(this._m[0], b.height), R = b.right + px(this._m[1], b.width), B = b.bottom + px(this._m[2], b.height), Q = b.left - px(this._m[3], b.width), l = [];
    for (const [t, was] of this._t) {
      const box = J(h('box', t._)), r = box ? new DOMRect(...box) : new DOMRect();
      const x = Math.max(r.left, Q), y = Math.max(r.top, T), w = Math.min(r.right, R) - x, k = Math.min(r.bottom, B) - y, on = !!box && w >= 0 && k >= 0 && t.isConnected, area = r.width * r.height, ratio = on ? area ? Math.min(1, w * k / area) : 1 : 0;
      const step = on ? 1 + this.thresholds.filter(z => ratio >= z && z > 0).length : 0;
      if (step === was) continue;
      this._t.set(t, step);
      l.push(new IntersectionObserverEntry({ target: t, isIntersecting: on && (ratio >= Math.min(...this.thresholds)), intersectionRatio: ratio, boundingClientRect: r, intersectionRect: on ? new DOMRect(x, y, w, k) : new DOMRect(), rootBounds: new DOMRect(Q, T, R - Q, B - T), time: h('now') }));
    }
    if (l.length) this._f(l, this);
  }
}
class PerformanceEntry { get [Symbol.toStringTag]() { return 'PerformanceEntry'; } toJSON() { return { ...this }; } } class PerformanceResourceTiming extends PerformanceEntry {} class PerformanceNavigationTiming extends PerformanceResourceTiming {} class PerformanceMark extends PerformanceEntry {} class PerformanceMeasure extends PerformanceEntry {}
class PerformanceObserver { constructor(f) { this._f = f; } observe() {} disconnect() {} takeRecords() { return []; } } PerformanceObserver.supportedEntryTypes = [];
def(G, { __observe() { for (const o of [...watching]) try { o._check(); } catch (e) { report(e); } } });

// ---- Animationen aus Skripten: springen sofort in den Endzustand ----
class Animation extends EventTarget {
  constructor(el, k, o) { super(); this.playState = 'finished'; this.effect = { target: el, getComputedTiming: () => ({}), getTiming: () => ({}), updateTiming() {} }; this.currentTime = 0; this.playbackRate = 1; this.onfinish = null; this.oncancel = null; this.id = '';
    const last = Array.isArray(k) ? k.at(-1) : k ? Object.fromEntries(Object.entries(k).map(([a, v]) => [a, Array.isArray(v) ? v.at(-1) : v])) : null, fill = o?.fill;
    this.ready = Promise.resolve(this); this.finished = new Promise(ok => { setTimeout(() => { if (this._x) return; if (last && (fill === 'forwards' || fill === 'both')) for (const p in last) if (!/^(offset|easing|composite)$/.test(p)) el.style[p] = last[p]; ok(this); const e = new Event('finish'); this.dispatchEvent(e); this.onfinish?.(e); }, o?.iterations === Infinity ? 2 ** 30 : 0); }); }
  play() {} pause() {} finish() {} cancel() { this._x = true; } reverse() {} commitStyles() {} persist() {} updatePlaybackRate() {}
}

// ---- Text, Bytes, Dateien ----
const buf = b => b instanceof ArrayBuffer ? b : b.byteLength === b.buffer.byteLength ? b.buffer : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
const utf8 = b => h('decode', buf(b), 'utf-8', false), toBytes = s => new Uint8Array(h('encode', String(s)));
const bytesOf64 = s => new Uint8Array(h('unb64', s)), latin1 = b => { let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096)); return s; };
class TextEncoder { get encoding() { return 'utf-8'; } encode(s = '') { return toBytes(s); } encodeInto(s, t) { const b = toBytes(s).subarray(0, t.length); t.set(b); return { read: s.length, written: b.length }; } }
class TextDecoder {
  constructor(l = 'utf-8', o = {}) { this.encoding = String(l).toLowerCase(); this.fatal = !!o.fatal; this.ignoreBOM = !!o.ignoreBOM; this._rest = null; }
  decode(b, o) { let u = b ? new Uint8Array(buf(b)) : new Uint8Array(0); if (this._rest) { const j = new Uint8Array(this._rest.length + u.length); j.set(this._rest); j.set(u, this._rest.length); u = j; this._rest = null; }
    if (o?.stream && /utf-?8/.test(this.encoding)) { let i = u.length - 1, n = 0; while (i >= 0 && n < 3 && (u[i] & 0xc0) === 0x80) { i--; n++; } if (i >= 0 && u[i] >= 0xc0 && n < (u[i] >= 0xf0 ? 3 : u[i] >= 0xe0 ? 2 : 1)) { this._rest = u.slice(i); u = u.slice(0, i); } }
    return u.length ? h('decode', buf(u), this.encoding, this.fatal) : ''; }
}
class Blob {
  constructor(p = [], o = {}) { this.type = String(o.type ?? '').toLowerCase(); this._p = [...p].map(x => x instanceof Blob ? x : typeof x === 'string' ? x : x instanceof ArrayBuffer || ArrayBuffer.isView(x) ? new Uint8Array(buf(x)).slice() : String(x)); }
  _bytes() { if (this._b) return this._b; const l = this._p.map(x => x instanceof Blob ? x._bytes() : typeof x === 'string' ? toBytes(x) : x), o = new Uint8Array(l.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of l) { o.set(x, i); i += x.length; } return this._b = o; }
  _text() { return utf8(this._bytes()); } get size() { return this._bytes().length; } async text() { return this._text(); } async arrayBuffer() { return this._bytes().slice().buffer; } async bytes() { return this._bytes().slice(); }
  slice(a = 0, b = this.size, t = '') { return new Blob([this._bytes().slice(a, b)], { type: t }); } stream() { return streamOf(this._bytes()); }
}
class File extends Blob { constructor(p, n, o = {}) { super(p, o); this.name = String(n); this.lastModified = o.lastModified ?? Date.now(); this.webkitRelativePath = ''; } }
const base64 = b => h('b64', buf(b));
const blobURL = b => 'data:' + (b.type || 'application/octet-stream') + ';base64,' + base64(b._bytes());
class FileReader extends EventTarget {
  constructor() { super(); this.readyState = 0; this.result = null; this.error = null; }
  _go(f) { this.readyState = 1; setTimeout(() => { this.result = f(); this.readyState = 2; for (const t of ['load', 'loadend']) { const e = new Event(t); this.dispatchEvent(e); this['on' + t]?.(e); } }, 0); }
  readAsText(b) { this._go(() => b._text()); } readAsDataURL(b) { this._go(() => blobURL(b)); } readAsArrayBuffer(b) { this._go(() => b._bytes().slice().buffer); } readAsBinaryString(b) { this._go(() => String.fromCharCode(...b._bytes())); } abort() {}
}

// ---- Datenströme ----
class ReadableStreamDefaultReader {
  constructor(s) { if (s.locked) throw new TypeError('Datenstrom ist gesperrt'); this._s = s; s._r = this; this.closed = new Promise((ok, no) => { s._closed.then(ok, no); }); this.closed.catch(() => {}); }
  read() { const s = this._s; if (!s) return Promise.reject(new TypeError('freigegeben')); if (s._q.length) { const value = s._q.shift(); s._pull(); return Promise.resolve({ value, done: false }); } if (s._err) return Promise.reject(s._err.e); if (s._end) return Promise.resolve({ value: undefined, done: true }); return new Promise((ok, no) => { s._w.push({ ok, no }); s._pull(); }); }
  releaseLock() { if (this._s) { this._s._r = null; this._s = null; } } cancel(r) { return this._s ? this._s.cancel(r) : Promise.resolve(); }
}
class ReadableStream {
  constructor(src = {}, st = {}) {
    this._src = src; this._q = []; this._w = []; this._r = null; this._end = false; this._err = null; this._busy = false; this._hwm = st?.highWaterMark ?? 1;
    this._closed = new Promise((ok, no) => { this._okc = ok; this._noc = no; }); this._closed.catch(() => {});
    const s = this;
    this._c = { get desiredSize() { return s._err ? null : s._hwm - s._q.length; }, enqueue(v) { if (s._end) throw new TypeError('Datenstrom ist geschlossen'); const w = s._w.shift(); w ? w.ok({ value: v, done: false }) : s._q.push(v); }, close() { if (s._end) return; s._end = true; for (const w of s._w.splice(0)) w.ok({ value: undefined, done: true }); s._okc(); }, error(e) { if (s._end || s._err) return; s._err = { e }; s._q = []; for (const w of s._w.splice(0)) w.no(e); s._noc(e); } };
    this._started = Promise.resolve(src?.start?.(this._c)).then(() => { this._go = true; this._pull(); }, e => this._c.error(e));
  }
  _pull() { if (!this._go || this._busy || this._end || this._err || !this._src?.pull || (this._q.length >= this._hwm && !this._w.length)) return; this._busy = true; Promise.resolve().then(() => this._src.pull(this._c)).then(() => { this._busy = false; if (this._w.length || this._q.length < this._hwm) this._pull(); }, e => { this._busy = false; this._c.error(e); }); }
  get locked() { return !!this._r; } getReader() { return new ReadableStreamDefaultReader(this); }
  cancel(r) { this._q = []; if (!this._end) { this._c.close(); return Promise.resolve(this._src?.cancel?.(r)).then(() => {}); } return Promise.resolve(); }
  tee() { const r = this.getReader(), c = []; const mk = i => new ReadableStream({ start(x) { c[i] = x; }, pull() {} }); const out = [mk(0), mk(1)]; (async () => { try { for (;;) { const { value, done } = await r.read(); if (done) break; for (const x of c) try { x.enqueue(value); } catch { /* geschlossen */ } } for (const x of c) x.close(); } catch (e) { for (const x of c) x.error(e); } })(); return out; }
  async pipeTo(w) { const r = this.getReader(), o = w.getWriter(); try { for (;;) { const { value, done } = await r.read(); if (done) break; await o.write(value); } await o.close(); } catch (e) { await o.abort(e).catch(() => {}); throw e; } }
  pipeThrough(t) { this.pipeTo(t.writable).catch(() => {}); return t.readable; }
  async *[Symbol.asyncIterator]() { const r = this.getReader(); try { for (;;) { const { value, done } = await r.read(); if (done) return; yield value; } } finally { r.releaseLock(); } } values() { return this[Symbol.asyncIterator](); }
  static from(it) { const i = it[Symbol.asyncIterator]?.() ?? it[Symbol.iterator](); return new ReadableStream({ async pull(c) { const { value, done } = await i.next(); done ? c.close() : c.enqueue(value); } }); }
}
class WritableStream {
  constructor(sink = {}) { this._k = sink; this._l = null; this._c = { error: e => { this._e = { e }; }, signal: new AbortSignal() }; this._p = Promise.resolve(sink?.start?.(this._c)); }
  get locked() { return !!this._l; } close() { return this.getWriter().close(); } abort(r) { return Promise.resolve(this._k?.abort?.(r)); }
  getWriter() { const s = this; let ok; const closed = new Promise(r => { ok = r; }); return this._l = { ready: Promise.resolve(), desiredSize: 1, closed, write: v => s._p = s._p.then(() => { if (s._e) throw s._e.e; return s._k?.write?.(v, s._c); }), close: () => s._p = s._p.then(() => s._k?.close?.(s._c)).then(ok), abort: r => Promise.resolve(s._k?.abort?.(r)), releaseLock() { s._l = null; } }; }
}
class TransformStream { constructor(t = {}) { let c; this.readable = new ReadableStream({ start(x) { c = x; } }); const k = { enqueue: v => c.enqueue(v), terminate: () => c.close(), error: e => c.error(e), get desiredSize() { return 1; } }; this.writable = new WritableStream({ start: () => t?.start?.(k), write: v => t?.transform ? t.transform(v, k) : k.enqueue(v), close: async () => { await t?.flush?.(k); c.close(); }, abort: e => c.error(e) }); } }
class TextDecoderStream extends TransformStream { constructor(l) { const d = new TextDecoder(l); super({ transform: (v, c) => { const s = d.decode(v, { stream: true }); if (s) c.enqueue(s); }, flush: c => { const s = d.decode(); if (s) c.enqueue(s); } }); } }
class TextEncoderStream extends TransformStream { constructor() { super({ transform: (v, c) => c.enqueue(toBytes(v)) }); } }
const streamOf = b => new ReadableStream({ start(c) { const u = typeof b === 'function' ? b() : b; if (u.length) c.enqueue(u); c.close(); } });

// ---- Antworten ----
class Body {
  _init(b) { this._d = typeof b === 'function' ? b : () => b; this.bodyUsed = false; }
  _use() { if (this.bodyUsed) throw new TypeError('Inhalt wurde schon gelesen'); this.bodyUsed = true; return this._d(); }
  async text() { const b = this._use(); return b == null ? '' : typeof b === 'string' ? b : b.text ? b.text() : b instanceof URLSearchParams ? b.toString() : utf8(b instanceof ReadableStream ? await all(b) : b); }
  async json() { return JSON.parse(await this.text()); }
  async bytes() { const b = this._use(); return b == null ? new Uint8Array(0) : typeof b === 'string' ? toBytes(b) : b.bytes ? b.bytes() : b instanceof Blob ? b._bytes() : b instanceof ReadableStream ? all(b) : new Uint8Array(buf(b)); }
  async arrayBuffer() { return buf(await this.bytes()); } async blob() { return new Blob([await this.bytes()], { type: this.headers.get('content-type') ?? '' }); } async formData() { const f = new FormData(); for (const [k, v] of new URLSearchParams(await this.text())) f.append(k, v); return f; }
  get body() { if (this._st !== undefined) return this._st; const b = this._d(); if (b == null) return this._st = null; const self = this; return this._st = b instanceof ReadableStream ? b : new ReadableStream({ async pull(c) { self.bodyUsed = true; const u = typeof b === 'string' ? toBytes(b) : b.bytes ? await b.bytes() : new Uint8Array(buf(b)); if (u.length) c.enqueue(u); c.close(); } }); }
}
async function all(s) { const l = [], r = s.getReader(); for (;;) { const { value, done } = await r.read(); if (done) break; l.push(typeof value === 'string' ? toBytes(value) : value); } return new Blob(l)._bytes(); }
class Response extends Body {
  constructor(b, i = {}) { super(); this._init(b instanceof FormData ? multipart(b).text : b ?? null); this.status = i.status ?? 200; this.statusText = i.statusText ?? ''; this.ok = this.status >= 200 && this.status < 300; this.headers = new Headers(i.headers); if (b instanceof Blob && b.type && !this.headers.has('content-type')) this.headers.set('content-type', b.type); this.url = i.url ?? ''; this.type = i.url ? 'basic' : 'default'; this.redirected = !!i.redirected; }
  clone() { if (this.bodyUsed) throw new TypeError('Inhalt wurde schon gelesen'); const d = this._d(); let src = this._d; if (d instanceof ReadableStream) { const [a, b] = d.tee(); this._d = () => a; this._st = undefined; src = () => b; } const r = new Response(null, this); r._d = src; return r; }
  static json(d, i = {}) { const r = new Response(JSON.stringify(d), i); if (!r.headers.has('content-type')) r.headers.set('content-type', 'application/json'); return r; } static error() { const r = new Response(null, { status: 200 }); r.status = 0; r.ok = false; r.type = 'error'; return r; } static redirect(u, s = 302) { return new Response(null, { status: s, headers: { location: u } }); }
}
/** Antwort des Hosts: Inhalt erst beim Lesen in die Sandbox holen. */
function fromHost(id, r) { const s = new Response(null, r); let t, b; s._d = () => ({ async text() { return t ??= b ? utf8(b) : h('bodyText', id); }, async bytes() { return (b ??= new Uint8Array(h('bodyBytes', id))).slice(); } }); s.redirected = !!r.redirected; return s; }
class Request extends Body { constructor(u, o = {}) { super(); const q = u instanceof Request ? u : null; this.url = q ? q.url : h('resolve', String(u.url ?? u)); this.method = (o.method ?? q?.method ?? 'GET').toUpperCase(); this.headers = new Headers(o.headers ?? q?.headers); this.credentials = o.credentials ?? q?.credentials ?? 'same-origin'; this.mode = o.mode ?? q?.mode ?? 'cors'; this.cache = o.cache ?? 'default'; this.redirect = o.redirect ?? 'follow'; this.referrer = 'about:client'; this.integrity = ''; this.signal = o.signal ?? q?.signal ?? new AbortSignal(); this._raw = o.body ?? q?._raw ?? null; this._init(this._raw); } clone() { return new Request(this); } }
const fetchPlain = G.fetch;
G.fetch = (u, o = {}) => u instanceof Request ? fetchPlain(u.url, { method: u.method, headers: u.headers, body: u._raw, credentials: u.credentials, signal: u.signal, ...o }) : fetchPlain(u instanceof URL ? u.href : u, o ?? {});
class FormData {
  constructor(f, by) { this._l = f ? J(h('formData', f._)) : []; if (by?.name) this._l.push([by.name, by.value]); } append(k, v, n) { this._l.push([String(k), v instanceof Blob ? n || !(v instanceof File) ? new File([v], n ?? 'blob', { type: v.type }) : v : String(v)]); } set(k, v, n) { this.delete(k); this.append(k, v, n); } get(k) { return this._l.find(e => e[0] === k)?.[1] ?? null; } getAll(k) { return this._l.filter(e => e[0] === k).map(e => e[1]); } has(k) { return this._l.some(e => e[0] === k); } delete(k) { this._l = this._l.filter(e => e[0] !== k); } entries() { return this._l[Symbol.iterator](); } keys() { return this._l.map(e => e[0])[Symbol.iterator](); } values() { return this._l.map(e => e[1])[Symbol.iterator](); } [Symbol.iterator]() { return this.entries(); } forEach(f) { this._l.forEach(([k, v]) => f(v, k, this)); }
}
function multipart(f) { const b = '----PrielFormBoundary' + h('uuid').replace(/-/g, ''), e = s => String(s).replace(/\r?\n/g, '%0D%0A').replace(/"/g, '%22'); return { type: 'multipart/form-data; boundary=' + b, text: f._l.map(([k, v]) => '--' + b + '\r\nContent-Disposition: form-data; name="' + e(k) + '"' + (v instanceof Blob ? '; filename="' + e(v.name) + '"\r\nContent-Type: ' + (v.type || 'application/octet-stream') + '\r\n\r\n' + v._text() : '\r\n\r\n' + v) + '\r\n').join('') + '--' + b + '--\r\n' }; }

// ---- Nachrichten ----
class MessageEvent extends Event { constructor(t, o = {}) { super(t, o); this.data = o.data ?? null; this.origin = o.origin ?? ''; this.source = o.source ?? null; this.ports = o.ports ?? []; this.lastEventId = ''; } }
class MessagePort extends EventTarget { constructor() { super(); this._m = null; this._on = false; this._q = []; } postMessage(d) { const o = this._o; if (o) setTimeout(() => o._get(d), 0); } _get(d) { if (!this._on) { this._q.push(d); return; } const e = new MessageEvent('message', { data: d }); this.dispatchEvent(e); try { this._m?.(e); } catch (x) { report(x); } } start() { this._on = true; for (const d of this._q.splice(0)) this._get(d); } close() { this._o = null; } get onmessage() { return this._m; } set onmessage(f) { this._m = f; this.start(); } }
class MessageChannel { constructor() { this.port1 = new MessagePort(); this.port2 = new MessagePort(); this.port1._o = this.port2; this.port2._o = this.port1; } }
const channels = new Map();
class BroadcastChannel extends EventTarget { constructor(n) { super(); this.name = String(n); this.onmessage = null; (channels.get(this.name) ?? channels.set(this.name, new Set()).get(this.name)).add(this); } postMessage(d) { for (const c of channels.get(this.name) ?? []) if (c !== this) setTimeout(() => { const e = new MessageEvent('message', { data: d }); c.dispatchEvent(e); c.onmessage?.(e); }, 0); } close() { channels.get(this.name)?.delete(this); } }
def(G, { __message(data, origin, from) { const src = typeof from === 'object' || from ? wrap(from)?.contentWindow : G.parent; const e = new MessageEvent('message', { data: JSON.parse(data), origin, source: src }); e.isTrusted = true; G.dispatchEvent(e); } });
// Verbindungen, die es hier nicht gibt, melden einen Fehler, statt das Skript abstürzen zu lassen.
const failing = (name, extra) => { const C = { [name]: class extends EventTarget { constructor(u) { super(); this.url = String(u ?? ''); this.readyState = 0; setTimeout(() => { this.readyState = 3; for (const t of ['error', 'close']) { const e = new Event(t); e.code = 1006; e.reason = ''; e.wasClean = false; this.dispatchEvent(e); this['on' + t]?.(e); } }, 0); } send() {} close() {} postMessage() {} terminate() {} } }[name]; return Object.assign(C, extra); };
const WebSocket = failing('WebSocket', { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 }), EventSource = failing('EventSource', { CONNECTING: 0, OPEN: 1, CLOSED: 2 }), Worker = failing('Worker'), SharedWorker = failing('SharedWorker');

// Dauerhafte Datenbank gibt es nicht: öffnen schlägt ordentlich fehl, Seiten weichen dann auf localStorage aus.
class IDBRequest extends EventTarget { constructor() { super(); this.readyState = 'pending'; this.result = undefined; this.error = null; this.onsuccess = this.onerror = null; } }
const idbFail = () => { const r = new IDBRequest(); setTimeout(() => { r.readyState = 'done'; r.error = new DOMException('IndexedDB fehlt in dieser Engine', 'UnknownError'); const e = new Event('error', { bubbles: true, cancelable: true }); r.dispatchEvent(e); r.onerror?.(e); }, 0); return r; };
const indexedDB = { open: idbFail, deleteDatabase: idbFail, databases: () => Promise.resolve([]), cmp: (a, b) => a < b ? -1 : a > b ? 1 : 0 };

// ---- Weitere Ereignisse ----
const ev = (name, P, d) => ({ [name]: class extends P { constructor(t, o = {}) { super(t, o); for (const k in d) this[k] = o[k] ?? d[k]; } } })[name];
const ErrorEvent = ev('ErrorEvent', Event, { message: '', filename: '', lineno: 0, colno: 0, error: null }), ProgressEvent = ev('ProgressEvent', Event, { lengthComputable: false, loaded: 0, total: 0 }), PopStateEvent = ev('PopStateEvent', Event, { state: null }), HashChangeEvent = ev('HashChangeEvent', Event, { oldURL: '', newURL: '' }), PromiseRejectionEvent = ev('PromiseRejectionEvent', Event, { promise: null, reason: undefined }), StorageEvent = ev('StorageEvent', Event, { key: null, oldValue: null, newValue: null, url: '', storageArea: null }), TransitionEvent = ev('TransitionEvent', Event, { propertyName: '', elapsedTime: 0, pseudoElement: '' }), AnimationEvent = ev('AnimationEvent', Event, { animationName: '', elapsedTime: 0, pseudoElement: '' }), SubmitEvent = ev('SubmitEvent', Event, { submitter: null }), CloseEvent = ev('CloseEvent', Event, { code: 0, reason: '', wasClean: false }), PageTransitionEvent = ev('PageTransitionEvent', Event, { persisted: false }), BeforeUnloadEvent = ev('BeforeUnloadEvent', Event, {}), ToggleEvent = ev('ToggleEvent', Event, { oldState: '', newState: '' }), ClipboardEvent = ev('ClipboardEvent', Event, { clipboardData: null }), DragEvent = ev('DragEvent', MouseEvent, { dataTransfer: null }), TouchEvent = ev('TouchEvent', UIEvent, { touches: [], targetTouches: [], changedTouches: [] }), CompositionEvent = ev('CompositionEvent', UIEvent, { data: '' }), FormDataEvent = ev('FormDataEvent', Event, { formData: null });

// ---- Tiefe Kopie ----
function copy(v, seen) {
  if (typeof v === 'function' || typeof v === 'symbol' || v instanceof Node) throw new DOMException('Wert kann nicht kopiert werden', 'DataCloneError');
  if (typeof v !== 'object' || v === null) return v;
  if (seen.has(v)) return seen.get(v);
  const put = o => { seen.set(v, o); return o; };
  if (v instanceof Date) return put(new Date(+v)); if (v instanceof RegExp) return put(new RegExp(v.source, v.flags)); if (v instanceof ArrayBuffer) return put(v.slice(0)); if (ArrayBuffer.isView(v)) return put(v instanceof DataView ? new DataView(v.buffer.slice(0)) : new v.constructor(v)); if (v instanceof Blob) return v;
  if (v instanceof Map) { const o = put(new Map()); for (const [a, b] of v) o.set(copy(a, seen), copy(b, seen)); return o; }
  if (v instanceof Set) { const o = put(new Set()); for (const a of v) o.add(copy(a, seen)); return o; }
  if (v instanceof Error) { const o = put(new (G[v.name]?.prototype instanceof Error ? G[v.name] : Error)(v.message)); o.stack = v.stack; return o; }
  const o = put(Array.isArray(v) ? new Array(v.length) : {}); for (const k of Object.keys(v)) o[k] = copy(v[k], seen); return o;
}

// ---- Sprache ----
const Intl = {};
const locs = l => JSON.stringify(l == null || typeof l === 'number' ? null : typeof l === 'string' ? l : [].concat(l).map(String));
const jsonOpts = o => JSON.stringify(o === undefined ? null : o, (k, v) => typeof v === 'bigint' ? Number(v) : v);
const num = n => typeof n === 'bigint' || typeof n === 'string' ? Number(n) : n;
const Fmt = (kind, methods) => {
  const F = { [kind]: function (l, o) { if (!(this instanceof F)) return new F(l, o); Object.defineProperty(this, '_a', { value: [locs(l), jsonOpts(o)] }); try { h('intl', kind, ...this._a, '', '[]'); } catch (e) { throw new RangeError(e.message); } } }[kind];
  for (const m of [...methods, 'resolvedOptions']) {
    const run = function (...a) { return J(h('intl', kind, ...this._a, m, JSON.stringify(a))); };
    if (m === 'format' && kind !== 'RelativeTimeFormat' && kind !== 'ListFormat') Object.defineProperty(F.prototype, m, { configurable: true, get() { return (...a) => run.call(this, ...conv1(kind, a)); } });
    else if (m === 'compare') Object.defineProperty(F.prototype, m, { configurable: true, get() { return (a, b) => run.call(this, String(a), String(b)); } });
    else def(F.prototype, { [m](...a) { return run.call(this, ...conv1(kind, a)); } });
  }
  F.supportedLocalesOf = l => [].concat(l ?? []); Object.defineProperty(F.prototype, Symbol.toStringTag, { value: 'Intl.' + kind }); return Intl[kind] = F;
};
const SPECIAL = n => n === Infinity || n === -Infinity || n !== n;
const conv1 = (kind, a) => kind === 'DateTimeFormat' ? a.map(d => d === undefined ? null : +d) : kind === 'NumberFormat' ? a.map(num) : kind === 'ListFormat' ? a.map(l => [...l]) : a;
Fmt('DateTimeFormat', ['format', 'formatToParts', 'formatRange']); Fmt('NumberFormat', ['format', 'formatToParts']); Fmt('PluralRules', ['select']); Fmt('Collator', ['compare']); Fmt('RelativeTimeFormat', ['format', 'formatToParts']); Fmt('ListFormat', ['format', 'formatToParts']); Fmt('DisplayNames', ['of']); Fmt('Segmenter', ['segment']);
{ const seg = Intl.Segmenter.prototype.segment; def(Intl.Segmenter.prototype, { segment(s) { const l = seg.call(this, String(s)); return { [Symbol.iterator]: () => l[Symbol.iterator](), containing: i => l.find(x => x.index <= i && i < x.index + x.segment.length) }; } }); }
Intl.getCanonicalLocales = l => J(h('intl', 'canonical', locs(l), 'null', '', '[]')); Intl.supportedValuesOf = k => J(h('intl', 'supported', 'null', 'null', k, '[]'));
class Locale { constructor(t, o = {}) { this.baseName = Intl.getCanonicalLocales(t)[0]; const p = this.baseName.split('-'); this.language = o.language ?? p[0]; this.region = o.region ?? p.slice(1).find(x => /^[A-Z]{2}$|^\d{3}$/.test(x)); this.script = o.script ?? p.slice(1).find(x => x.length === 4); } toString() { return this.baseName; } maximize() { return this; } minimize() { return this; } } Intl.Locale = Locale;
const FULL = { year: 'numeric', month: 'numeric', day: 'numeric' }, TIME = { hour: 'numeric', minute: 'numeric', second: 'numeric' };
const has = (o, l) => o && l.some(k => o[k] !== undefined), DK = ['weekday', 'year', 'month', 'day', 'dateStyle'], TK = ['hour', 'minute', 'second', 'timeStyle', 'fractionalSecondDigits', 'dayPeriod'];
def(Date.prototype, {
  toLocaleDateString(l, o) { return isNaN(this) ? 'Invalid Date' : new Intl.DateTimeFormat(l, has(o, DK) ? o : { ...FULL, ...o }).format(this); }, toLocaleTimeString(l, o) { return isNaN(this) ? 'Invalid Date' : new Intl.DateTimeFormat(l, has(o, TK) ? o : { ...TIME, ...o }).format(this); }, toLocaleString(l, o) { return isNaN(this) ? 'Invalid Date' : new Intl.DateTimeFormat(l, has(o, [...DK, ...TK]) ? o : { ...FULL, ...TIME, ...o }).format(this); },
});
const nf = function (l, o) { return SPECIAL(Number(this)) ? String(this).replace('Infinity', '∞') : new Intl.NumberFormat(l, o).format(this); };
def(Number.prototype, { toLocaleString: nf }); def(BigInt.prototype, { toLocaleString: nf });
const plain = /^[\x20-\x7e]*$/, cmp = String.prototype.localeCompare;
def(String.prototype, { localeCompare(o, l, p) { return new Intl.Collator(l, p).compare(this, o); }, toLocaleUpperCase() { return this.toUpperCase(); }, toLocaleLowerCase() { return this.toLowerCase(); } });

// ---- Kryptografie: nur Prüfsummen ----
const digests = new Map(); let digestId = 1;
const subtle = { digest: (a, d) => new Promise((ok, no) => { const id = digestId++; digests.set(id, { ok, no }); h('digest', id, String(a?.name ?? a), buf(d)); }) };
for (const k of ['encrypt', 'decrypt', 'sign', 'verify', 'generateKey', 'importKey', 'exportKey', 'deriveKey', 'deriveBits', 'wrapKey', 'unwrapKey']) subtle[k] = () => Promise.reject(new DOMException('crypto.subtle.' + k + ' fehlt in dieser Engine', 'NotSupportedError'));
def(G, { __digest(id, r) { const p = digests.get(id); digests.delete(id); r.startsWith('x:') ? p.no(new DOMException(r.slice(2), 'OperationError')) : p.ok(bytesOf64(r).buffer); } });

class FontFace { constructor(f, s) { this.family = f; this.status = 'loaded'; this.loaded = Promise.resolve(this); } load() { return this.loaded; } }
const FONTS = Object.assign(new EventTarget(), { status: 'loaded', size: 0, load: () => Promise.resolve([]), check: () => true, add() { return FONTS; }, delete() { return false; }, clear() {}, has: () => false, forEach() {}, [Symbol.iterator]: () => [][Symbol.iterator]() }); FONTS.ready = Promise.resolve(FONTS);
// Klassen, nach denen Skripte nur fragen.
const NAMES = {}; for (const n of ['History', 'Location', 'Navigator', 'Screen', 'Storage', 'Performance', 'PerformanceEntry', 'CSSStyleDeclaration', 'CSSMediaRule', 'CSSKeyframesRule', 'CSSFontFaceRule', 'StyleSheetList', 'MediaQueryList', 'NamedNodeMap', 'DOMStringMap', 'FileList', 'DataTransfer', 'Crypto', 'CryptoKey', 'SubtleCrypto', 'ElementInternals', 'VisualViewport', 'CDATASection', 'XMLDocument', 'Plugin', 'MimeType', 'ValidityState', 'WebGLRenderingContext', 'IdleDeadline', 'RadioNodeList', 'HTMLOptionsCollection', 'HTMLFormControlsCollection', 'KeyframeEffect', 'AnimationEffect', 'DocumentTimeline', 'SVGNumber', 'SVGPoint', 'SVGMatrix', 'SVGTransform', 'ServiceWorker', 'Notification']) NAMES[n] = { [n]: class { constructor() { throw new TypeError('Illegal constructor'); } } }[n];
delete NAMES.WebGLRenderingContext; NAMES.Notification.permission = 'denied'; NAMES.Notification.requestPermission = () => Promise.resolve('denied');
const EXPORTS = { DOMException, Attr, CustomElementRegistry, CSSRule, CSSStyleRule, StyleSheet, CSSStyleSheet, CanvasGradient, CanvasPattern, Path2D, ImageData, TextMetrics, DOMMatrix, DOMMatrixReadOnly: DOMMatrix, WebKitCSSMatrix: DOMMatrix, DOMPoint, DOMPointReadOnly: DOMPoint, CanvasRenderingContext2D, ShadowRoot, DocumentType, ProcessingInstruction, SVGAnimatedString, SVGAnimatedLength, SVGLength, DOMRectReadOnly, DOMParser, XMLSerializer, NodeFilter, TreeWalker, NodeIterator, Range, StaticRange: Range, AbstractRange: Range, Selection, IntersectionObserverEntry, Animation, TextEncoder, TextDecoder, Blob, File, FileReader, ReadableStream, ReadableStreamDefaultReader, WritableStream, TransformStream, TextDecoderStream, TextEncoderStream, MessageEvent, MessagePort, MessageChannel, BroadcastChannel, WebSocket, EventSource, Worker, SharedWorker, IDBRequest, indexedDB, PerformanceEntry, PerformanceResourceTiming, PerformanceNavigationTiming, PerformanceMark, PerformanceMeasure, ErrorEvent, ProgressEvent, PopStateEvent, HashChangeEvent, PromiseRejectionEvent, StorageEvent, TransitionEvent, AnimationEvent, SubmitEvent, CloseEvent, PageTransitionEvent, BeforeUnloadEvent, ToggleEvent, ClipboardEvent, DragEvent, TouchEvent, CompositionEvent, FormDataEvent, Intl, FontFace, FontFaceSet: FONTS.constructor, ...NAMES,
  visualViewport: Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, scale: 1 }), isSecureContext: true, get origin() { return location.origin; }, crossOriginIsolated: false, reportError: report, createImageBitmap: async i => { const b = i instanceof Blob ? await new Promise((ok, no) => { const m = document.createElement('img'); m.onload = () => ok(m); m.onerror = no; m.src = blobURL(i); }) : i; return { width: b.naturalWidth ?? b.width, height: b.naturalHeight ?? b.height, _bitmap: b, close() {} }; }, scheduler: { postTask: (f, o) => new Promise((ok, no) => setTimeout(() => { try { ok(f()); } catch (e) { no(e); } }, o?.delay ?? 0)), yield: () => new Promise(r => setTimeout(r, 0)) } };
for (const [k, d] of [['width', 'innerWidth'], ['height', 'innerHeight'], ['pageTop', 'scrollY'], ['pageLeft', 'scrollX']]) Object.defineProperty(EXPORTS.visualViewport, k, { get: () => G[d] });
if (!Array.fromAsync) def(Array, { fromAsync: async (it, f) => { const o = []; for await (const x of it) o.push(f ? await f(x, o.length) : x); return o; } });
def(Error, { captureStackTrace(o) { if (o && !Object.hasOwn(o, 'stack')) Object.defineProperty(o, 'stack', { value: new Error().stack, writable: true, configurable: true }); } });
{ const depth = h('framed'); const up = depth ? frameWindow(0) : G, top = depth > 1 ? frameWindow(-1) : up; def(G, { parent: up, top, frameElement: null }); }
`;
