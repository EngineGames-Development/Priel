// Läuft INNERHALB von QuickJS. Baut DOM- und Web-APIs auf __h(op, …) auf.
import { EARLY, CANVAS, MORE } from './bootstrap-more.js';

export const BOOTSTRAP = String.raw`(() => {
'use strict';
const H0 = globalThis.__h; delete globalThis.__h;
const OP = {}; JSON.parse(H0(-1)).forEach((n, i) => { OP[n] = i; });
const h = (op, ...a) => H0(OP[op], ...a);
const J = s => s == null ? null : JSON.parse(s);
const G = globalThis;
const def = (o, props) => { for (const k of Reflect.ownKeys(props)) { const d = Object.getOwnPropertyDescriptor(props, k); d.enumerable = false; d.configurable = true; Object.defineProperty(o, k, d); } return o; };

// ---- Ereignisse ----
class Event {
  constructor(type, o = {}) { this.type = String(type); this.bubbles = !!o.bubbles; this.cancelable = !!o.cancelable; this.composed = !!o.composed; this.defaultPrevented = false; this.target = this.currentTarget = null; this.eventPhase = 0; this.timeStamp = h('now'); this.isTrusted = false; }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stop = true; }
  stopImmediatePropagation() { this._stop = this._now = true; }
  composedPath() { return this._path ? [...this._path] : []; }
  initEvent(t, b, c) { this.type = t; this.bubbles = !!b; this.cancelable = !!c; }
  get returnValue() { return !this.defaultPrevented; } set returnValue(v) { if (!v) this.preventDefault(); }
  get srcElement() { return this.target; }
}
class CustomEvent extends Event { constructor(t, o = {}) { super(t, o); this.detail = o.detail ?? null; } initCustomEvent(t, b, c, d) { this.initEvent(t, b, c); this.detail = d; } }
class UIEvent extends Event { constructor(t, o = {}) { super(t, o); for (const k in o) if (!(k in this)) this[k] = o[k]; } }
class MouseEvent extends UIEvent { constructor(t, o = {}) { super(t, Object.assign({ clientX: 0, clientY: 0, pageX: 0, pageY: 0, screenX: 0, screenY: 0, offsetX: 0, offsetY: 0, button: 0, buttons: 0, detail: 0, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, relatedTarget: null }, o)); this.x = this.clientX; this.y = this.clientY; } getModifierState() { return false; } }
class PointerEvent extends MouseEvent { constructor(t, o) { super(t, o); this.pointerId = 1; this.pointerType = 'mouse'; this.isPrimary = true; } }
class WheelEvent extends MouseEvent {}
class KeyboardEvent extends UIEvent { constructor(t, o = {}) { super(t, Object.assign({ key: '', code: '', keyCode: 0, which: 0, repeat: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }, o)); } }
class InputEvent extends UIEvent {}
class FocusEvent extends UIEvent {}

const L = Symbol('listeners'), H = Symbol('handlers'), HC = Symbol('compiled');
class EventTarget {
  addEventListener(type, fn, o) {
    if (!fn || o?.signal?.aborted) return;
    if (!this) return G.addEventListener(type, fn, o); // Aufruf ohne window.
    const capture = typeof o === 'object' && o ? !!o.capture : !!o;
    const list = (this[L] ??= {})[type] ??= [];
    if (list.some(l => l.fn === fn && l.capture === capture)) return;
    const l = { fn, capture, once: !!o?.once };
    list.push(l);
    if (o?.signal) o.signal.addEventListener('abort', () => this.removeEventListener(type, fn, o));
  }
  removeEventListener(type, fn, o) {
    if (!this) return G.removeEventListener(type, fn, o);
    const capture = typeof o === 'object' && o ? !!o.capture : !!o;
    const list = this[L]?.[type];
    if (list) this[L][type] = list.filter(l => l.fn !== fn || l.capture !== capture);
  }
  dispatchEvent(ev) {
    if (!this) return G.dispatchEvent(ev);
    if (!(ev instanceof Event)) throw new TypeError('Argument 1 ist kein Event');
    let path = [this], targets = 0;
    if (this instanceof Node) {
      const p = J(h('path', this._, ev.composed));
      path = p[0].map(wrap); targets = p[1] && p[1].map(wrap);
      if (path.at(-1) === document && ev.type !== 'load') path.push(G);
    }
    ev.target = this; ev._path = path; ev._stop = ev._now = false;
    const run = (t, i, phase) => {
      if (ev._stop) return;
      if (targets) { ev.target = targets[i] ?? targets.at(-1); if (ev.target === t) phase = 2; }
      ev.currentTarget = t; ev.eventPhase = phase;
      for (const l of [...(t[L]?.[ev.type] || [])]) {
        if (phase !== 2 && l.capture !== (phase === 1)) continue;
        if (l.once) t.removeEventListener(ev.type, l.fn, l.capture);
        try { typeof l.fn === 'function' ? l.fn.call(t, ev) : l.fn.handleEvent(ev); } catch (e) { report(e); }
        if (ev._now) return;
      }
      if (phase !== 1) {
        const f = handler(t, ev.type);
        if (f) try { if (f.call(t, ev) === false) ev.preventDefault(); } catch (e) { report(e); }
      }
    };
    for (let i = path.length - 1; i > 0; i--) if (!targets || targets[i] !== path[i]) run(path[i], i, 1);
    run(this, 0, 2);
    for (let i = 1; i < path.length; i++) if (ev.bubbles || (targets && targets[i] === path[i])) run(path[i], i, 3);
    ev.currentTarget = null; ev.eventPhase = 0;
    if (targets) ev.target = targets.at(-1) === G ? targets.at(-2) : targets.at(-1);
    return !ev.defaultPrevented;
  }
}
function handler(t, type) {
  const own = t[H]?.[type];
  if (own !== undefined) return own;
  if (!(t instanceof Element)) return null;
  const src = t.getAttribute('on' + type);
  if (!src) return null;
  const c = (t[HC] ??= {});
  if (c[type]?.src !== src) { let f = null; try { f = new Function('event', src); } catch (e) { report(e); } c[type] = { src, f }; }
  return c[type].f;
}
const HANDLERS = 'click dblclick mousedown mouseup mousemove mouseover mouseout mouseenter mouseleave wheel keydown keyup keypress input change submit reset focus blur load error scroll resize contextmenu select pointerdown pointerup pointermove touchstart touchend touchmove DOMContentLoaded hashchange popstate beforeunload unload message toggle transitionend animationend'.split(' ');
const onProps = proto => { for (const t of HANDLERS) Object.defineProperty(proto, 'on' + t, { configurable: true, get() { return handler(this, t); }, set(f) { (this[H] ??= {})[t] = typeof f === 'function' ? f : null; } }); };
function report(e) { h('error', e instanceof Error ? e.name + ': ' + e.message + (e.stack ? '\n' + e.stack.trimEnd() : '') : String(e)); }

// ---- Knoten ----
${EARLY}
const cache = new Map();
const wrap = d => {
  if (d == null) return null;
  if (typeof d === 'number') { const k = cache.get(d); if (k) return k; d = h('ref', d); }
  if (typeof d === 'string') d = JSON.parse(d);
  if (typeof d === 'number') return cache.get(d);
  let n = cache.get(d.id);
  if (!n) {
    const C = d.t === 1 ? byTag(d.tag, d.ns) : d.t === 3 ? Text : d.t === 8 ? Comment : d.t === 9 ? Document : d.t === 11 ? d.tag === '#shadow' ? ShadowRoot : DocumentFragment : d.t === 10 ? DocumentType : Node;
    n = Object.create(C.prototype);
    Object.defineProperty(n, '_', { value: d.id });
    if (d.t === 1) Object.defineProperty(n, '_t', { value: d.tag });
    if (d.ns) Object.defineProperty(n, '_ns', { value: d.ns });
    Object.defineProperty(n, 'nodeType', { value: d.t });
    cache.set(d.id, n);
  }
  return n;
};
const list = s => J(s).map(wrap);
class NodeList extends Array { static get [Symbol.species]() { return Array; } item(i) { return this[i] ?? null; } }
class HTMLCollection extends NodeList { namedItem(k) { return this.find(e => e.id === k || e.getAttribute('name') === k) ?? null; } }
const nodeList = a => Object.setPrototypeOf(a, NodeList.prototype), collection = a => Object.setPrototypeOf(a, HTMLCollection.prototype);
const conv = n => n instanceof Node ? n : document.createTextNode(String(n));

class Node extends EventTarget {
  get nodeName() { return this.nodeType === 1 ? this.tagName : this.nodeType === 3 ? '#text' : this.nodeType === 8 ? '#comment' : this.nodeType === 9 ? '#document' : '#document-fragment'; }
  get ownerDocument() { return document; }
  get parentNode() { return wrap(h('parent', this._)); }
  get parentElement() { const p = this.parentNode; return p?.nodeType === 1 ? p : null; }
  get childNodes() { return nodeList(list(h('children', this._, false))); }
  get firstChild() { return wrap(h('child', this._, 0)); }
  get lastChild() { return wrap(h('child', this._, -1)); }
  get nextSibling() { return wrap(h('sibling', this._, 1, false)); }
  get previousSibling() { return wrap(h('sibling', this._, -1, false)); }
  get isConnected() { return h('connected', this._); }
  get textContent() { return this.nodeType === 9 ? null : h('text', this._); }
  set textContent(v) {
    v = v == null ? '' : String(v);
    if (this.nodeType === 3 || this.nodeType === 8) { setData(this, v); return; }
    changing(this, () => h('setText', this._, v));
  }
  get nodeValue() { return this.nodeType === 3 || this.nodeType === 8 ? h('text', this._) : null; }
  set nodeValue(v) { if (this.nodeType === 3 || this.nodeType === 8) setData(this, v == null ? '' : String(v)); }
  hasChildNodes() { return !!this.firstChild; }
  contains(o) { return !!o && !!o._ && h('contains', this._, o._); }
  get assignedSlot() { return wrap(h('slot', this._)); }
  insertBefore(n, ref) {
    if (!(n instanceof Node)) throw new TypeError('Argument 1 ist kein Node');
    const frag = n.nodeType === 11, scripts = frag ? n.querySelectorAll('script') : n._t === 'script' ? [n] : [];
    const moved = frag ? (watchers.size ? [...n.childNodes] : null) : [n];
    const from = watchers.size && !frag ? n.parentNode : null, was = from && [n.previousSibling, n.nextSibling];
    const kids = registry.size ? customs(n) : null;
    h('insert', this._, n._, ref ? ref._ : 0);
    if (from) mutated({ type: 'childList', target: from, removedNodes: [n], addedNodes: [], previousSibling: was[0], nextSibling: was[1] });
    if (watchers.size && moved.length) mutated({ type: 'childList', target: this, addedNodes: moved, removedNodes: [], previousSibling: moved[0].previousSibling, nextSibling: moved.at(-1).nextSibling });
    if (kids) settle(kids);
    for (const s of scripts) h('script', s._);
    return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { if (n.parentNode !== this) throw new DOMException('kein Kind dieses Knotens', 'NotFoundError'); detach(n); return n; }
  replaceChild(n, old) { if (n === old) return old; this.insertBefore(n, old); detach(old); return old; }
  cloneNode(deep) { const n = wrap(h('clone', this._, !!deep)); if (registry.size) for (const e of customs(n)) upgrade(e); return n; }
  getRootNode(o) { let n = this; for (;;) { while (n.parentNode) n = n.parentNode; if (!o?.composed || !(n instanceof ShadowRoot)) return n; n = n.host; } }
  isEqualNode(o) { return !!o && this.nodeType === o.nodeType && (this.nodeType === 1 ? this.outerHTML === o.outerHTML : this.textContent === o.textContent); }
  lookupNamespaceURI() { return null; } isDefaultNamespace() { return true; }
  isSameNode(o) { return this === o; }
  normalize() { for (const c of [...this.childNodes]) { if (c.nodeType === 3) { if (!c.data) c.remove(); else if (c.previousSibling?.nodeType === 3) { c.previousSibling.data += c.data; c.remove(); } } else c.normalize(); } }
  compareDocumentPosition(o) { return h('compare', this._, o._); }
}
const ParentNode = {
  get children() { return collection(list(h('children', this._, true))); },
  get firstElementChild() { return this.children[0] ?? null; },
  get lastElementChild() { return this.children.at(-1) ?? null; },
  get childElementCount() { return this.children.length; },
  querySelector(s) { return wrap(h('query', this._, String(s), false)); },
  querySelectorAll(s) { return nodeList(list(h('query', this._, String(s), true))); },
  getElementsByTagName(t) { return collection(this.querySelectorAll(t)); }, getElementsByTagNameNS(_, t) { return this.getElementsByTagName(t); },
  getElementsByClassName(c) { return collection(this.querySelectorAll(c.trim().split(/\s+/).map(x => '.' + CSS.escape(x)).join(''))); },
  append(...n) { for (const x of n) this.appendChild(conv(x)); },
  prepend(...n) { const f = this.firstChild; for (const x of n) this.insertBefore(conv(x), f); },
  replaceChildren(...n) { this.textContent = ''; this.append(...n); }, getElementById(i) { return wrap(h('byId', this._, String(i))); },
};
const ChildNode = {
  remove() { detach(this); },
  before(...n) { const p = this.parentNode; if (p) for (const x of n) p.insertBefore(conv(x), this); },
  after(...n) { const p = this.parentNode, r = this.nextSibling; if (p) for (const x of n) p.insertBefore(conv(x), r); },
  replaceWith(...n) { this.before(...n); this.remove(); },
  get nextElementSibling() { return wrap(h('sibling', this._, 1, true)); },
  get previousElementSibling() { return wrap(h('sibling', this._, -1, true)); },
};
class CharacterData extends Node { get data() { return h('text', this._); } set data(v) { setData(this, v == null ? '' : String(v)); } get length() { return this.data.length; }
  appendData(s) { this.data += s; } insertData(i, s) { const d = this.data; this.data = d.slice(0, i) + s + d.slice(i); } deleteData(i, n) { const d = this.data; this.data = d.slice(0, i) + d.slice(i + n); } replaceData(i, n, s) { const d = this.data; this.data = d.slice(0, i) + s + d.slice(i + n); } substringData(i, n) { return this.data.slice(i, i + n); } }
class Text extends CharacterData { constructor(t = '') { super(); return wrap(h('create', 3, String(t))); } splitText(i) { const t = document.createTextNode(this.data.slice(i)); this.data = this.data.slice(0, i); this.after(t); return t; } get wholeText() { return this.data; } }
class Comment extends CharacterData { constructor(t = '') { super(); return wrap(h('create', 8, String(t))); } }
class DocumentFragment extends Node { constructor() { super(); return wrap(h('create', 11, '')); } }
def(CharacterData.prototype, ChildNode); def(DocumentFragment.prototype, ParentNode);

const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
function styleProxy(el) {
  const read = () => { const m = new Map(); for (const [k, v] of J(h('inline', el._))) m.set(k, v); return m; };
  const write = m => el.setAttribute('style', [...m].map(([k, v]) => k + ': ' + v).join('; '));
  const api = {
    getPropertyValue: k => (read().get(k) || '').replace(/\s*!important$/, ''),
    setProperty: (k, v, p) => { const m = read(); if (v == null || v === '') m.delete(k); else m.set(k, v + (p ? ' !important' : '')); write(m); },
    removeProperty: k => { const m = read(), v = m.get(k) || ''; m.delete(k); write(m); return v; },
  };
  return new Proxy(api, {
    get(t, k) { if (typeof k !== 'string') return undefined; if (k in t) return t[k]; if (k === 'cssText') return el.getAttribute('style') || ''; if (k === 'length') return read().size; return api.getPropertyValue(k === 'cssFloat' ? 'float' : kebab(k)); },
    set(t, k, v) { if (k === 'cssText') el.setAttribute('style', v); else api.setProperty(k === 'cssFloat' ? 'float' : kebab(k), v == null ? '' : String(v)); return true; },
    has: () => true,
  });
}
class DOMTokenList {
  constructor(el, a) { this._e = el; this._a = a; }
  _r() { return (this._e.getAttribute(this._a) || '').split(/\s+/).filter(Boolean); }
  _w(l) { this._e.setAttribute(this._a, l.join(' ')); }
  get length() { return this._r().length; } get value() { return this._e.getAttribute(this._a) || ''; } set value(v) { this._e.setAttribute(this._a, v); }
  item(i) { return this._r()[i] ?? null; } contains(c) { return this._r().includes(c); }
  add(...c) { this._w([...new Set([...this._r(), ...c.map(String)])]); } remove(...c) { this._w(this._r().filter(x => !c.includes(x))); }
  toggle(c, f) { const on = f ?? !this.contains(c); on ? this.add(c) : this.remove(c); return on; }
  replace(a, b) { const l = this._r(), i = l.indexOf(a); if (i < 0) return false; l[i] = b; this._w(l); return true; }
  forEach(f) { this._r().forEach(f); } [Symbol.iterator]() { return this._r()[Symbol.iterator](); } toString() { return this.value; }
}
class DOMRect { constructor(x = 0, y = 0, w = 0, k = 0) { this.x = this.left = x; this.y = this.top = y; this.width = w; this.height = k; this.right = x + w; this.bottom = y + k; } toJSON() { return { ...this }; } }

class Element extends Node {
  get tagName() { return this._ns || this._t === 'svg' ? this._t : this._t.toUpperCase(); } get localName() { return this._t; }
  get namespaceURI() { return this._ns ?? (this._t === 'svg' || (this.parentNode && this.closest('svg') && !this.closest('foreignobject')) ? SVG_NS : XHTML_NS); }
  getAttribute(n) { return h('attr', this._, String(n).toLowerCase()); }
  setAttribute(n, v) { setAttr(this, String(n).toLowerCase(), String(v)); }
  removeAttribute(n) { n = String(n).toLowerCase(); if (this.hasAttribute(n)) setAttr(this, n, null); }
  hasAttribute(n) { return this.getAttribute(n) !== null; }
  toggleAttribute(n, f) { const on = f ?? !this.hasAttribute(n); on ? this.setAttribute(n, '') : this.removeAttribute(n); return on; }
  getAttributeNS(_, n) { return this.getAttribute(n); } setAttributeNS(_, n, v) { this.setAttribute(n, v); } removeAttributeNS(_, n) { this.removeAttribute(n); } hasAttributeNS(_, n) { return this.hasAttribute(n); } hasAttributes() { return this.getAttributeNames().length > 0; }
  getAttributeNode(n) { return this.attributes.find(a => a.name === String(n).toLowerCase()) ?? null; } setAttributeNode(a) { this.setAttribute(a.name, a.value); return null; } removeAttributeNode(a) { this.removeAttribute(a.name); return a; }
  getAttributeNames() { return J(h('attrs', this._)).map(a => a[0]); }
  get attributes() { const el = this, l = J(h('attrs', this._)).map(([name, value]) => new Attr(name, value, el)); for (const a of l) if (!(a.name in l)) Object.defineProperty(l, a.name, { value: a, configurable: true }); return def(l, { item(i) { return this[i] ?? null; }, getNamedItem(n) { return this.find(a => a.name === n) ?? null; }, setNamedItem(a) { el.setAttribute(a.name, a.value); }, removeNamedItem(n) { el.removeAttribute(n); } }); }
  get id() { return this.getAttribute('id') || ''; } set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; } set className(v) { this.setAttribute('class', v); }
  get classList() { return own(this, 'cl', el => new DOMTokenList(el, 'class')); } set classList(v) { this.className = v; }
  get part() { return own(this, 'part', el => new DOMTokenList(el, 'part')); } get slot() { return this.getAttribute('slot') || ''; } set slot(v) { this.setAttribute('slot', v); }
  get dataset() { const el = this; return new Proxy({}, { get: (_, k) => typeof k === 'string' ? el.getAttribute('data-' + kebab(k)) ?? undefined : undefined, set: (_, k, v) => { el.setAttribute('data-' + kebab(k), v); return true; }, deleteProperty: (_, k) => { el.removeAttribute('data-' + kebab(k)); return true; }, has: (_, k) => el.hasAttribute('data-' + kebab(k)), ownKeys: () => el.getAttributeNames().filter(n => n.startsWith('data-')).map(n => camel(n.slice(5))), getOwnPropertyDescriptor: (_, k) => ({ enumerable: true, configurable: true, value: el.getAttribute('data-' + kebab(k)) }) }); }
  get style() { return own(this, 'st', styleProxy); } set style(v) { this.setAttribute('style', v); }
  get innerHTML() { return h('html', this._, false); } set innerHTML(v) { changing(this, () => __names(J(h('setHtml', this._, String(v ?? ''))))); }
  get outerHTML() { return h('html', this._, true); } set outerHTML(v) { this.insertAdjacentHTML('beforebegin', v); this.remove(); }
  get innerText() { return h('innerText', this._); } set innerText(v) { this.textContent = v; }
  insertAdjacentHTML(p, s) { p = p.toLowerCase(); changing(/^before|^after(end)/.test(p) && p !== 'beforeend' ? this.parentNode ?? this : this, () => __names(J(h('adjacent', this._, p, String(s)))), true); }
  insertAdjacentElement(p, e) { ({ beforebegin: () => this.before(e), afterbegin: () => this.prepend(e), beforeend: () => this.append(e), afterend: () => this.after(e) })[p.toLowerCase()](); return e; }
  insertAdjacentText(p, t) { this.insertAdjacentElement(p, document.createTextNode(t)); }
  matches(s) { return h('matches', this._, String(s)); }
  closest(s) { for (let e = this; e; e = e.parentElement) if (e.matches(s)) return e; return null; }
  getBoundingClientRect() { return new DOMRect(...J(h('rect', this._))); }
  getClientRects() { const b = h('box', this._); return b ? [new DOMRect(...J(b))] : []; }
  checkVisibility() { return !!h('box', this._); }
  get offsetWidth() { return Math.round(this.getBoundingClientRect().width); } get offsetHeight() { return Math.round(this.getBoundingClientRect().height); }
  get offsetTop() { return Math.round(this.getBoundingClientRect().top + G.scrollY); } get offsetLeft() { return Math.round(this.getBoundingClientRect().left); }
  get offsetParent() { return h('box', this._) ? document.body : null; } get clientTop() { return parseFloat(h('computed', this._, 'border-top-width')) || 0; } get clientLeft() { return parseFloat(h('computed', this._, 'border-left-width')) || 0; }
  get clientWidth() { return this === document.documentElement ? G.innerWidth : this.offsetWidth; } get clientHeight() { return this === document.documentElement ? G.innerHeight : this.offsetHeight; }
  get scrollWidth() { return this.clientWidth; } get scrollHeight() { return this === document.documentElement || this === document.body ? h('docHeight') : this.clientHeight + h('scrollMax', this._); }
  get scrollTop() { return this === document.documentElement ? G.scrollY : h('scrollTop', this._, null); } set scrollTop(v) { this === document.documentElement ? G.scrollTo(0, v) : h('scrollTop', this._, +v || 0); }
  get scrollLeft() { return 0; } set scrollLeft(v) {}
  scrollIntoView() { h('scrollIntoView', this._); } scrollTo(x, y) { this.scrollTop = typeof x === 'object' ? x.top ?? 0 : y; } scroll(x, y) { this.scrollTo(x, y); } scrollBy(x, y) { this.scrollTop += typeof x === 'object' ? x.top ?? 0 : y; }
  focus() { h('focus', this._); } blur() { h('focus', 0); } click() { h('click', this._); }
  get hidden() { return this.hasAttribute('hidden'); } set hidden(v) { this.toggleAttribute('hidden', !!v); }
  get tabIndex() { return +(this.getAttribute('tabindex') ?? -1); } set tabIndex(v) { this.setAttribute('tabindex', v); }
  attachShadow(o) { return wrap(h('attachShadow', this._, o?.mode === 'closed' ? 'closed' : 'open')); }
  get shadowRoot() { return wrap(h('shadow', this._)); }
  animate(k, o) { return new Animation(this, k, o); } getAnimations() { return []; }
  setPointerCapture() {} releasePointerCapture() {} hasPointerCapture() { return false; } requestFullscreen() { return Promise.reject(new TypeError('Vollbild nicht erlaubt')); }
  get prefix() { return null; } setHTMLUnsafe(v) { this.innerHTML = v; }
}
def(Element.prototype, ParentNode); def(Element.prototype, ChildNode); onProps(Element.prototype);
class HTMLElement extends Element {
  constructor() {
    super();
    const d = byClass.get(new.target);
    if (!d) throw new TypeError('Illegal constructor');
    const top = d.stack.at(-1);
    if (top) { d.stack[d.stack.length - 1] = null; return Object.setPrototypeOf(top, new.target.prototype); }
    const n = wrap(h('create', 1, d.tag));
    Object.setPrototypeOf(n, new.target.prototype);
    n[CE] = { d, on: false }; h('defined', n._, d.tag === d.name ? '' : d.name);
    return n;
  }
  attachInternals() { const el = this; return { setFormValue() {}, setValidity() {}, checkValidity: () => true, reportValidity: () => true, states: new Set(), get shadowRoot() { return el.shadowRoot; }, get form() { return el.closest('form'); }, labels: [], willValidate: false, validity: { valid: true }, validationMessage: '' }; }
  showPopover() { this.setAttribute('open', ''); } hidePopover() { this.removeAttribute('open'); } togglePopover() {} get isContentEditable() { return false; } get contentEditable() { return this.getAttribute('contenteditable') ?? 'inherit'; } set contentEditable(v) { this.setAttribute('contenteditable', v); }
}
class SVGElement extends Element { get ownerSVGElement() { return this.parentElement?.closest('svg') ?? null; } get viewportElement() { return this.ownerSVGElement; } getBBox() { const r = this.getBoundingClientRect(); return { x: 0, y: 0, width: r.width, height: r.height }; } getComputedTextLength() { return h('textSize', '16px Arial', this.textContent) && J(h('textSize', '16px Arial', this.textContent))[0]; } getTotalLength() { return 0; } getPointAtLength() { return { x: 0, y: 0 }; } createSVGRect() { return new DOMRect(); } getCTM() { return null; } getScreenCTM() { return null; } }
const reflect = (C, names, kind) => { for (const n of names) { const [p, a] = n.split(':'); const attr = a || p.toLowerCase(); Object.defineProperty(C.prototype, p, { configurable: true, get() { const v = this.getAttribute(attr); return kind === 'bool' ? v !== null : kind === 'url' ? (v === null ? '' : h('resolve', v)) : kind === 'num' ? parseInt(v) || 0 : v ?? ''; }, set(v) { kind === 'bool' ? this.toggleAttribute(attr, !!v) : this.setAttribute(attr, v); } }); } };
reflect(HTMLElement, ['title', 'lang', 'dir', 'name', 'type', 'rel', 'target', 'alt', 'placeholder', 'htmlFor:for', 'content', 'media', 'method']);
reflect(HTMLElement, ['disabled', 'required', 'multiple', 'autofocus', 'open', 'async', 'defer', 'noModule', 'draggable', 'defaultChecked:checked'], 'bool');
class HTMLAnchorElement extends HTMLElement { toString() { return this.href; } }
reflect(HTMLAnchorElement, ['href'], 'url');
for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']) Object.defineProperty(HTMLAnchorElement.prototype, k, { configurable: true, get() { return this.href ? new URL(this.href)[k] : ''; } });
class HTMLLinkElement extends HTMLElement {} reflect(HTMLLinkElement, ['href'], 'url');
class HTMLScriptElement extends HTMLElement { static supports(t) { return t === 'classic' || t === 'module' || t === 'importmap'; } get text() { return this.textContent; } set text(v) { this.textContent = v; } } reflect(HTMLScriptElement, ['src'], 'url');
class HTMLImageElement extends HTMLElement { get complete() { return J(h('image', this._))[2]; } get naturalWidth() { return J(h('image', this._))[0]; } get naturalHeight() { return J(h('image', this._))[1]; } get width() { return this.offsetWidth; } set width(v) { this.setAttribute('width', v); } get height() { return this.offsetHeight; } set height(v) { this.setAttribute('height', v); } decode() { return Promise.resolve(); } }
reflect(HTMLImageElement, ['src'], 'url');
class HTMLFormElement extends HTMLElement { get elements() { return this.querySelectorAll('input,select,textarea,button'); } submit() { h('submit', this._); } requestSubmit() { if (this.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))) h('submit', this._); } reset() { h('reset', this._); } } reflect(HTMLFormElement, ['action'], 'url');
class FormControl extends HTMLElement { get value() { return h('value', this._, null); } set value(v) { h('value', this._, v == null ? '' : String(v)); } get form() { return this.closest('form'); } select() { this.focus(); } setSelectionRange() {} checkValidity() { return !this.required || !!this.value; } reportValidity() { return this.checkValidity(); } setCustomValidity() {} get defaultValue() { return this.getAttribute('value') || ''; } set defaultValue(v) { this.setAttribute('value', v ?? ''); } get validity() { const v = this.checkValidity(); return { valid: v, valueMissing: !v }; } get validationMessage() { return ''; } get willValidate() { return !this.disabled; } get selectionStart() { return this.value.length; } set selectionStart(v) {} get selectionEnd() { return this.value.length; } set selectionEnd(v) {} setRangeText(t) { this.value += t; } get readOnly() { return this.hasAttribute('readonly'); } set readOnly(v) { this.toggleAttribute('readonly', !!v); } get labels() { return this.id ? document.querySelectorAll('label[for="' + this.id + '"]') : []; } }
class HTMLInputElement extends FormControl { get type() { return (this.getAttribute('type') || 'text').toLowerCase(); } set type(v) { this.setAttribute('type', v); } get checked() { return h('checked', this._, null); } set checked(v) { h('checked', this._, !!v); } get valueAsNumber() { return parseFloat(this.value); } set valueAsNumber(v) { this.value = v; } get files() { return this.type === 'file' ? [] : null; } get list() { return null; } get indeterminate() { return false; } set indeterminate(v) {} }
class HTMLTextAreaElement extends FormControl { get type() { return 'textarea'; } get defaultValue() { return this.textContent; } set defaultValue(v) { this.textContent = v; } } class HTMLButtonElement extends FormControl { get value() { return this.getAttribute('value') || ''; } set value(v) { this.setAttribute('value', v); } get type() { return this.getAttribute('type') || 'submit'; } set type(v) { this.setAttribute('type', v); } }
class HTMLSelectElement extends FormControl { get type() { return this.multiple ? 'select-multiple' : 'select-one'; } get length() { return this.options.length; } get options() { return this.querySelectorAll('option'); } get selectedIndex() { return h('selected', this._, null); } set selectedIndex(i) { h('selected', this._, +i); } get selectedOptions() { const o = this.options[this.selectedIndex]; return o ? [o] : []; } add(o) { this.appendChild(o); } }
class HTMLOptionElement extends HTMLElement { get defaultSelected() { return this.hasAttribute('selected'); } set defaultSelected(v) { this.toggleAttribute('selected', !!v); } get label() { return this.getAttribute('label') ?? this.text; } set label(v) { this.setAttribute('label', v); } get form() { return this.closest('form'); } get value() { return this.getAttribute('value') ?? this.textContent.trim(); } set value(v) { this.setAttribute('value', v); } get text() { return this.textContent.trim(); } set text(v) { this.textContent = v; } get selected() { return this.closest('select')?.selectedOptions[0] === this; } set selected(v) { const s = this.closest('select'); if (v && s) s.selectedIndex = [...s.options].indexOf(this); } get index() { return [...(this.closest('select')?.options || [])].indexOf(this); } }
class HTMLTemplateElement extends HTMLElement { get content() { return own(this, 'content', el => wrap(h('content', el._))); } }
class HTMLStyleElement extends HTMLElement { get sheet() { return own(this, 'sheet', el => sheetOf(el)); } get disabled() { return false; } set disabled(v) {} }
Object.defineProperty(HTMLLinkElement.prototype, 'sheet', { configurable: true, get() { return own(this, 'sheet', el => sheetOf(el)); } });
class HTMLDialogElement extends HTMLElement { show() { this.open = true; } showModal() { this.open = true; } close(v) { if (v !== undefined) this.returnValue = v; if (!this.open) return; this.open = false; setTimeout(() => this.dispatchEvent(new Event('close')), 0); } }
class HTMLSlotElement extends HTMLElement { assignedNodes(o) { const a = list(h('assigned', this._)); return a.length || !o?.flatten ? a : [...this.childNodes]; } assignedElements(o) { return this.assignedNodes(o).filter(n => n.nodeType === 1); } }
class HTMLMediaElement extends HTMLElement { play() { return Promise.reject(new DOMException('Wiedergabe wird nicht unterstützt', 'NotSupportedError')); } pause() {} load() {} canPlayType() { return ''; } get paused() { return true; } get duration() { return NaN; } get currentTime() { return 0; } set currentTime(v) {} get readyState() { return 0; } get networkState() { return 3; } get buffered() { return { length: 0 }; } get textTracks() { return collection([...this.querySelectorAll('track')].map(t => t.track)); } addTextTrack() { return new TextTrack(); } get ended() { return false; } get error() { return null; } }
class HTMLVideoElement extends HTMLMediaElement { get videoWidth() { return 0; } get videoHeight() { return 0; } } class HTMLAudioElement extends HTMLMediaElement {}
class TextTrack extends EventTarget { constructor() { super(); this.cues = this.activeCues = []; this.mode = 'disabled'; this.oncuechange = null; } addCue() {} removeCue() {} }
class HTMLTrackElement extends HTMLElement { get track() { return own(this, 'track', () => new TextTrack()); } get readyState() { return 0; } }
class HTMLTableElement extends HTMLElement { get rows() { return collection(this.querySelectorAll('tr')); } get tBodies() { return collection(this.querySelectorAll('tbody')); } insertRow(i = -1) { const b = this.tBodies[0] ?? this.appendChild(document.createElement('tbody')), r = document.createElement('tr'); b.insertBefore(r, i < 0 ? null : b.children[i] ?? null); return r; } }
class HTMLTableRowElement extends HTMLElement { get cells() { return collection([...this.children]); } get rowIndex() { return [...(this.closest('table')?.rows ?? [])].indexOf(this); } insertCell(i = -1) { const c = document.createElement('td'); this.insertBefore(c, i < 0 ? null : this.children[i] ?? null); return c; } }
${CANVAS}
const TAGS = { a: HTMLAnchorElement, area: HTMLAnchorElement, link: HTMLLinkElement, script: HTMLScriptElement, img: HTMLImageElement, form: HTMLFormElement, input: HTMLInputElement, textarea: HTMLTextAreaElement, button: HTMLButtonElement, select: HTMLSelectElement, option: HTMLOptionElement, template: HTMLTemplateElement, canvas: HTMLCanvasElement, iframe: HTMLIFrameElement, style: HTMLStyleElement, dialog: HTMLDialogElement, slot: HTMLSlotElement, video: HTMLVideoElement, audio: HTMLAudioElement, track: HTMLTrackElement, table: HTMLTableElement, tr: HTMLTableRowElement };
// Übrige Elemente ohne eigenes Verhalten: nur die Klassen, nach denen Skripte fragen.
const PLAIN = { div: 'Div', span: 'Span', p: 'Paragraph', ul: 'UList', ol: 'OList', li: 'LI', body: 'Body', head: 'Head', html: 'Html', title: 'Title', meta: 'Meta', base: 'Base', br: 'BR', hr: 'HR', pre: 'Pre', label: 'Label', fieldset: 'FieldSet', legend: 'Legend', details: 'Details', td: 'TableCell', th: 'TableCell', tbody: 'TableSection', thead: 'TableSection', tfoot: 'TableSection', caption: 'TableCaption', picture: 'Picture', source: 'Source', object: 'Object', embed: 'Embed', progress: 'Progress', meter: 'Meter', output: 'Output', datalist: 'DataList', optgroup: 'OptGroup', blockquote: 'Quote', q: 'Quote', map: 'Map', menu: 'Menu', data: 'Data', time: 'Time', param: 'Param', font: 'Font', del: 'Mod', ins: 'Mod', dl: 'DList' };
const MORE_CLASSES = {};
for (const t in PLAIN) { const n = 'HTML' + PLAIN[t] + 'Element'; TAGS[t] = MORE_CLASSES[n] ??= { [n]: class extends HTMLElement {} }[n]; }
class HTMLUnknownElement extends HTMLElement {}
for (const h of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) TAGS[h] = MORE_CLASSES.HTMLHeadingElement ??= class HTMLHeadingElement extends HTMLElement {};
const SVG_TAGS = {};
for (const [t, n] of Object.entries({ svg: 'SVG', g: 'G', path: 'Path', rect: 'Rect', circle: 'Circle', ellipse: 'Ellipse', line: 'Line', polygon: 'Polygon', polyline: 'Polyline', text: 'Text', tspan: 'TSpan', use: 'Use', defs: 'Defs', image: 'Image', symbol: 'Symbol' })) { const k = 'SVG' + n + 'Element'; SVG_TAGS[t] = MORE_CLASSES[k] = { [k]: class extends (n === 'SVG' ? SVGElement : MORE_CLASSES.SVGGraphicsElement ??= class SVGGraphicsElement extends SVGElement {}) {} }[k]; }
TAGS.svg = SVG_TAGS.svg;
const byTag = (t, ns) => ns === SVG_NS ? SVG_TAGS[t] ?? SVGElement : Object.hasOwn(TAGS, t) ? TAGS[t] : HTMLElement;

class Document extends Node {
  constructor() { super(); return wrap(h('parse', '', true)); }
  get documentElement() { return wrap(J(h('children', this._, true))[0]); } get doctype() { const d = this.firstChild; return d?.nodeType === 10 ? d : null; }
  get head() { return this.documentElement?.children.find(e => e._t === 'head') ?? null; } get body() { return this.documentElement?.children.find(e => e._t === 'body') ?? null; } set body(v) { this.body?.replaceWith(v); }
  getElementsByName(n) { return this.querySelectorAll('[name="' + n + '"]'); }
  createElement(t, o) {
    t = String(t).toLowerCase();
    const d = registry.size && (registry.get(o?.is ?? t));
    if (d && d.tag === t) try { return new d.C(); } catch (e) { report(e); }
    return wrap(h('create', 1, t));
  }
  createElementNS(ns, t) {
    t = String(t).replace(/^.*:/, '');
    if (!ns || ns === XHTML_NS) return this.createElement(t);
    const id = J(h('create', 1, t.toLowerCase())); h('setNS', id.id ?? id, ns);
    return wrap({ ...id, ns });
  }
  createAttribute(n) { return new Attr(String(n).toLowerCase(), '', null); } createCDATASection(t) { return this.createTextNode(t); } createProcessingInstruction() { return this.createComment(''); }
  adoptNode(n) { n.parentNode?.removeChild(n); return n; }
  createTreeWalker(r, w, f) { return new TreeWalker(r, w, f); } createNodeIterator(r, w, f) { return new NodeIterator(r, w, f); }
  getSelection() { return selection; } get styleSheets() { return own(this, 'x', () => 0), [...this.querySelectorAll('style,link[rel~="stylesheet"]')].map(e => e.sheet); }
  get adoptedStyleSheets() { return adopted(this); } set adoptedStyleSheets(v) { adopt(this, v); }
  elementsFromPoint(x, y) { const o = []; for (let e = this.elementFromPoint(x, y); e; e = e.parentElement) o.push(e); return o; }
  get fullscreenElement() { return null; } get fullscreenEnabled() { return false; } get pictureInPictureEnabled() { return false; } get fonts() { return FONTS; } get timeline() { return { currentTime: h('now') }; } get scrollingElement() { return this.documentElement; } get inputEncoding() { return 'UTF-8'; } get charset() { return 'UTF-8'; } get designMode() { return 'off'; } get wasDiscarded() { return false; } get prerendering() { return false; } get lastModified() { return new Date().toLocaleString('en-US'); } get dir() { return this.documentElement?.dir ?? ''; } set dir(v) { this.documentElement.dir = v; }
  get embeds() { return this.querySelectorAll('embed'); } get plugins() { return []; } get all() { return this.querySelectorAll('*'); } getAnimations() { return []; } queryCommandSupported() { return false; } hasStorageAccess() { return Promise.resolve(false); } exitFullscreen() { return Promise.resolve(); }
  createTextNode(t) { return wrap(h('create', 3, String(t))); } createComment(t) { return wrap(h('create', 8, String(t))); } createDocumentFragment() { return wrap(h('create', 11, '')); }
  createEvent(t) { return /^(mouse|ui)/i.test(t) ? new MouseEvent('') : /^key/i.test(t) ? new KeyboardEvent('') : new CustomEvent(''); } importNode(n, d) { return n.cloneNode(d); }
  createRange() { return new Range(); }
  get title() { return this === document ? h('title', null) : this.querySelector('title')?.textContent ?? ''; } set title(v) { h('title', String(v)); }
  get cookie() { return h('cookie', null); } set cookie(v) { h('cookie', String(v)); }
  get readyState() { return h('ready'); } get URL() { return location.href; } get documentURI() { return location.href; } get baseURI() { return h('resolve', ''); } get domain() { return location.hostname; } get referrer() { return ''; }
  get location() { return location; } set location(v) { location.href = v; } get defaultView() { return G; }
  get activeElement() { return wrap(h('active', this._)) ?? this.body; } hasFocus() { return true; }
  get forms() { return this.querySelectorAll('form'); } get images() { return this.querySelectorAll('img'); } get links() { return this.querySelectorAll('a[href]'); } get scripts() { return this.querySelectorAll('script'); }
  get currentScript() { return wrap(h('currentScript')); } get visibilityState() { return 'visible'; } get hidden() { return false; } get compatMode() { return 'CSS1Compat'; } get characterSet() { return 'UTF-8'; } get contentType() { return 'text/html'; }
  write(...s) { const c = this.currentScript; c ? c.insertAdjacentHTML('afterend', s.join('')) : this.body.insertAdjacentHTML('beforeend', s.join('')); } writeln(...s) { this.write(...s, '\n'); } open() {} close() {}
  elementFromPoint(x, y) { return wrap(h('fromPoint', +x, +y)); } execCommand() { return false; }
}
def(Document.prototype, ParentNode); onProps(Document.prototype);
const document = wrap(h('document'));
const implementation = { hasFeature: () => true, createHTMLDocument: t => { const d = wrap(h('parse', '<!DOCTYPE html><html><head><title></title></head><body></body></html>', false)); d.querySelector('title').textContent = t ?? ''; return d; }, createDocument: () => wrap(h('parse', '', true)), createDocumentType: () => null };
def(Document.prototype, { get implementation() { return implementation; } });

// ---- URL ----
class URLSearchParams {
  constructor(i = '') { this._l = []; if (typeof i === 'string') { for (const p of i.replace(/^\?/, '').split('&')) if (p) { const k = p.indexOf('='); const d = s => { s = s.replace(/\+/g, ' '); try { return decodeURIComponent(s); } catch { return s; } }; this._l.push(k < 0 ? [d(p), ''] : [d(p.slice(0, k)), d(p.slice(k + 1))]); } } else if (i[Symbol.iterator]) for (const [k, v] of i) this._l.push([String(k), String(v)]); else for (const k in i) this._l.push([k, String(i[k])]); }
  get(k) { return this._l.find(e => e[0] === k)?.[1] ?? null; } getAll(k) { return this._l.filter(e => e[0] === k).map(e => e[1]); } has(k) { return this._l.some(e => e[0] === k); }
  append(k, v) { this._l.push([String(k), String(v)]); this._u?.(); } delete(k) { this._l = this._l.filter(e => e[0] !== k); this._u?.(); }
  set(k, v) { const e = this._l.find(x => x[0] === k); if (e) { e[1] = String(v); this._l = this._l.filter(x => x[0] !== k || x === e); this._u?.(); } else this.append(k, v); }
  toString() { const e = s => encodeURIComponent(s).replace(/%20/g, '+'); return this._l.map(([k, v]) => e(k) + '=' + e(v)).join('&'); }
  forEach(f) { this._l.forEach(([k, v]) => f(v, k, this)); } entries() { return this._l[Symbol.iterator](); } keys() { return this._l.map(e => e[0])[Symbol.iterator](); } values() { return this._l.map(e => e[1])[Symbol.iterator](); } [Symbol.iterator]() { return this.entries(); } get size() { return this._l.length; } sort() { this._l.sort((a, b) => a[0] < b[0] ? -1 : 1); }
}
class URL {
  constructor(u, b) { const p = J(h('url', String(u), b === undefined ? null : String(b))); if (!p) throw new TypeError('Ungültige URL: ' + u); this._p = p; this.searchParams = new URLSearchParams(p.search); this.searchParams._u = () => { const s = this.searchParams.toString(); this._set('search', s ? '?' + s : ''); }; }
  _set(k, v) { const p = J(h('urlSet', this._p.href, k, String(v))); if (p) this._p = p; }
  toString() { return this.href; } toJSON() { return this.href; } static canParse(u, b) { try { new URL(u, b); return true; } catch { return false; } } static parse(u, b) { try { return new URL(u, b); } catch { return null; } } static createObjectURL(b) { return blobURL(b); } static revokeObjectURL() {}
}
for (const k of ['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'username', 'password']) Object.defineProperty(URL.prototype, k, { configurable: true, get() { return this._p[k]; }, set(v) { this._set(k, v); } });
const location = { assign: u => h('navigate', String(u), false), replace: u => h('navigate', String(u), true), reload: () => h('navigate', null, true), toString: () => location.href, get ancestorOrigins() { return []; } };
for (const k of ['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(location, k, { enumerable: true, get: () => J(h('url', h('location'), null))[k], set: v => h('navigate', k === 'href' ? String(v) : J(h('urlSet', h('location'), k, String(v))).href, false) });

// ---- Zeitgeber ----
let next = 1; const timers = new Map();
const timer = (f, ms, args, repeat) => { const id = next++; timers.set(id, { f, args, repeat }); h('timer', id, Math.max(0, +ms || 0), repeat); return id; };
G.setTimeout = (f, ms, ...a) => timer(f, ms, a, false); G.setInterval = (f, ms, ...a) => timer(f, ms, a, true);
G.clearTimeout = G.clearInterval = G.cancelIdleCallback = id => { if (timers.delete(id)) h('clearTimer', id); };
const rafs = new Map();
G.requestAnimationFrame = f => { const id = next++; if (!rafs.size) h('raf'); rafs.set(id, f); return id; }; G.cancelAnimationFrame = id => { rafs.delete(id); };
def(G, { __raf(t) { const l = [...rafs]; rafs.clear(); for (const [, f] of l) try { f(t); } catch (e) { report(e); } } });
G.requestIdleCallback = f => timer(() => f({ didTimeout: false, timeRemaining: () => 10 }), 1, [], false);
def(G, { __timer(id) { const t = timers.get(id); if (!t) return; if (!t.repeat) timers.delete(id); typeof t.f === 'function' ? t.f(...t.args) : (0, eval)(String(t.f)); } });
G.queueMicrotask = f => { Promise.resolve().then(f).catch(report); };

const imports = new Map();
def(G, { __import(base, spec) { return new Promise((ok, no) => { const id = next++; imports.set(id, { ok, no }); h('import', id, String(spec), base); }); }, __imported(id, m, e) { const p = imports.get(id); if (!p) return; imports.delete(id); m ? p.ok(m) : p.no(new TypeError(e)); } });

// ---- Konsole ----
const show = (v, d = 0, seen = []) => {
  if (typeof v === 'string') return d ? JSON.stringify(v) : v;
  if (typeof v === 'function') return 'ƒ ' + (v.name || 'anonym') + '()';
  if (typeof v === 'bigint') return v + 'n';
  if (typeof v !== 'object' || v === null) return String(v);
  if (v instanceof Error) return v.name + ': ' + v.message + (v.stack ? '\n' + v.stack.trimEnd() : '');
  if (v instanceof Element) return '<' + v._t + (v.id ? '#' + v.id : '') + (v.className ? '.' + v.className.trim().split(/\s+/).join('.') : '') + '>';
  if (v instanceof Node) return v.nodeName;
  if (v === G) return 'Window';
  if (seen.includes(v)) return '[Zirkulär]';
  if (d > 2) return Array.isArray(v) ? '[…]' : '{…}';
  const s = [...seen, v];
  if (Array.isArray(v)) return '[' + v.slice(0, 100).map(x => show(x, d + 1, s)).join(', ') + (v.length > 100 ? ', …' : '') + ']';
  if (v instanceof Map) return 'Map(' + v.size + ') {' + [...v].slice(0, 50).map(([a, b]) => show(a, d + 1, s) + ' => ' + show(b, d + 1, s)).join(', ') + '}';
  if (v instanceof Set) return 'Set(' + v.size + ') {' + [...v].slice(0, 50).map(x => show(x, d + 1, s)).join(', ') + '}';
  if (v instanceof Date || v instanceof RegExp) return String(v);
  const n = v.constructor?.name;
  return (n && n !== 'Object' ? n + ' ' : '') + '{' + Object.keys(v).slice(0, 50).map(k => k + ': ' + show(v[k], d + 1, s)).join(', ') + '}';
};
const log = lvl => (...a) => { if (typeof a[0] === 'string' && /%[sdifoOc]/.test(a[0])) { const f = a.shift(); a.unshift(f.replace(/%([sdifoOc])/g, (m, c) => { if (!a.length) return m; const v = a.shift(); return c === 'c' ? '' : show(v); })); } h('console', lvl, a.map(x => show(x)).join(' ')); };
const counts = {}, starts = {};
G.console = { log: log('log'), info: log('info'), debug: log('debug'), warn: log('warn'), error: log('error'), dir: log('log'), table: log('log'), trace: log('log'), group: log('log'), groupCollapsed: log('log'), groupEnd() {}, assert: (c, ...a) => { if (!c) log('error')('Assertion fehlgeschlagen:', ...a); }, count: (k = 'default') => log('log')(k + ': ' + (counts[k] = (counts[k] || 0) + 1)), time: (k = 'default') => { starts[k] = h('now'); }, timeEnd: (k = 'default') => log('log')(k + ': ' + (h('now') - starts[k]).toFixed(2) + ' ms'), clear: () => h('console', 'clear', '') };

// ---- Netzwerk ----
class Headers { constructor(i = {}) { this._m = new Map(); const e = i instanceof Headers ? i._m : Array.isArray(i) ? i : Object.entries(i || {}); for (const [k, v] of e) this.set(k, v); } get(k) { return this._m.get(k.toLowerCase()) ?? null; } set(k, v) { this._m.set(String(k).toLowerCase(), String(v)); } has(k) { return this._m.has(k.toLowerCase()); } append(k, v) { this.set(k, this.has(k) ? this.get(k) + ', ' + v : v); } delete(k) { this._m.delete(k.toLowerCase()); } forEach(f) { this._m.forEach((v, k) => f(v, k, this)); } entries() { return this._m.entries(); } [Symbol.iterator]() { return this._m.entries(); } }
const pending = new Map(); let reqId = 1;
G.fetch = (u, o = {}) => new Promise((ok, no) => {
  if (u instanceof Request) { o = { ...u, ...o }; u = u.url; }
  if (o.signal?.aborted) { const e = new Error('Abgebrochen'); e.name = 'AbortError'; return no(e); }
  const hd = new Headers(o.headers); let body = o.body ?? null;
  if (body instanceof FormData) { const m = multipart(body); hd.set('content-type', m.type); body = m.text; }
  else if (body instanceof Blob) { if (body.type && !hd.has('content-type')) hd.set('content-type', body.type); body = body._text(); }
  else if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) body = utf8(body);
  else if (typeof body === 'string' && !hd.has('content-type')) hd.set('content-type', 'text/plain;charset=UTF-8');
  if (body instanceof URLSearchParams) { if (!hd.has('content-type')) hd.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8'); body = body.toString(); }
  const id = reqId++; pending.set(id, { ok, no });
  o.signal?.addEventListener('abort', () => { if (pending.delete(id)) { const e = new Error('Abgebrochen'); e.name = 'AbortError'; no(e); } });
  h('fetch', id, String(u), JSON.stringify({ method: (o.method || 'GET').toUpperCase(), headers: Object.fromEntries(hd), body: body === null ? null : String(body), credentials: o.credentials }));
});
def(G, { __fetched(id, r) { const p = pending.get(id); if (!p) return; pending.delete(id); r.error ? p.no(new TypeError(r.error)) : p.ok(fromHost(id, r)); } });
class XMLHttpRequestEventTarget extends EventTarget {}
class XMLHttpRequest extends XMLHttpRequestEventTarget {
  constructor() { super(); this.upload = new XMLHttpRequestEventTarget(); this.timeout = 0; this.withCredentials = false; this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.response = null; this.responseType = ''; this._h = {}; }
  open(m, u) { this._m = m; this._u = u; this.readyState = 1; } setRequestHeader(k, v) { this._h[k] = v; } getResponseHeader(k) { return this._r?.headers.get(k) ?? null; } getAllResponseHeaders() { return this._r ? [...this._r.headers].map(([k, v]) => k + ': ' + v).join('\r\n') : ''; } abort() { this._x = true; } overrideMimeType() {}
  send(b) { const fire = t => { if (this._x) return; const e = new Event(t); e.target = this; this.dispatchEvent(e); this['on' + t]?.call(this, e); };
    fetch(this._u, { method: this._m, headers: this._h, body: b }).then(async r => { this._r = r; this.status = r.status; this.statusText = r.statusText; this.responseURL = r.url; const rt = this.responseType; try { if (rt === 'arraybuffer') this.response = await r.arrayBuffer(); else if (rt === 'blob') this.response = await r.blob(); else { this.responseText = await r.text(); this.response = rt === 'json' ? JSON.parse(this.responseText) : rt === 'document' ? new DOMParser().parseFromString(this.responseText, 'text/html') : this.responseText; } } catch { this.response = null; } this.readyState = 4; fire('readystatechange'); fire('load'); fire('loadend'); }, () => { this.readyState = 4; fire('readystatechange'); fire('error'); fire('loadend'); }); }
}
class AbortSignal extends EventTarget {
  constructor() { super(); this.aborted = false; this.reason = undefined; this.onabort = null; } throwIfAborted() { if (this.aborted) throw this.reason; }
  _fire(r) { if (this.aborted) return; this.aborted = true; this.reason = r ?? new DOMException('Abgebrochen', 'AbortError'); const e = new Event('abort'); this.dispatchEvent(e); this.onabort?.(e); }
  static abort(r) { const s = new AbortSignal(); s._fire(r); return s; } static timeout(ms) { const s = new AbortSignal(); setTimeout(() => s._fire(new DOMException('Zeit abgelaufen', 'TimeoutError')), ms); return s; }
  static any(l) { const s = new AbortSignal(); for (const x of l) { if (x.aborted) { s._fire(x.reason); break; } x.addEventListener('abort', () => s._fire(x.reason)); } return s; }
}
class AbortController { constructor() { this.signal = new AbortSignal(); } abort(r) { this.signal._fire(r); } }

// ---- Speicher ----
const storage = area => new Proxy({ getItem: k => h('storage', area, 'get', String(k), null), setItem: (k, v) => { h('storage', area, 'set', String(k), String(v)); }, removeItem: k => { h('storage', area, 'del', String(k), null); }, clear: () => { h('storage', area, 'clear', '', null); }, key: i => J(h('storage', area, 'keys', '', null))[i] ?? null }, {
  get(t, k) { if (typeof k !== 'string') return undefined; if (k === 'length') return J(h('storage', area, 'keys', '', null)).length; return k in t ? t[k] : t.getItem(k) ?? undefined; }, set(t, k, v) { t.setItem(k, v); return true; }, deleteProperty(t, k) { t.removeItem(k); return true; }, ownKeys: () => J(h('storage', area, 'keys', '', null)), getOwnPropertyDescriptor: (t, k) => ({ enumerable: true, configurable: true, writable: true, value: h('storage', area, 'get', String(k), null) }) });

// ---- Fenster ----
${MORE}
for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent']) def(G, { [k]: EventTarget.prototype[k] });
onProps(G);
const dims = { innerWidth: 0, innerHeight: 1, outerWidth: 0, outerHeight: 1, scrollX: 2, scrollY: 3, pageXOffset: 2, pageYOffset: 3, devicePixelRatio: 4 };
for (const k in dims) Object.defineProperty(G, k, { configurable: true, get: () => J(h('view'))[dims[k]], set(v) { Object.defineProperty(G, k, { value: v, writable: true, configurable: true }); } });
const push = rep => (s, _, u) => { h('pushState', u == null ? null : String(u), rep, JSON.stringify(s ?? null)); };
const camelStyle = el => new Proxy({ getPropertyValue: k => h('computed', el._, k) }, { get: (t, k) => typeof k !== 'string' ? undefined : k in t ? t[k] : h('computed', el._, k === 'cssFloat' ? 'float' : kebab(k)) });
const LANG = h('lang');
Object.assign(G, {
  window: G, self: G, frames: G, document, name: '', closed: false, opener: null, length: 0,
  history: { get length() { return 1; }, get state() { return J(h('histState')); }, pushState: push(false), replaceState: push(true), back: () => h('go', -1), forward: () => h('go', 1), go: n => h('go', +n || 0), scrollRestoration: 'auto' },
  navigator: { userAgent: h('ua'), appVersion: '5.0', appName: 'Netscape', product: 'Gecko', vendor: '', platform: 'Win32', language: LANG, languages: [LANG], onLine: true, cookieEnabled: true, hardwareConcurrency: 4, deviceMemory: 8, maxTouchPoints: 0, plugins: [], mimeTypes: [], webdriver: false, pdfViewerEnabled: false, appCodeName: 'Mozilla', productSub: '20030107', vendorSub: '', permissions: { query: () => Promise.resolve({ state: 'denied', addEventListener() {}, removeEventListener() {}, onchange: null }) }, javaEnabled: () => false, userActivation: { hasBeenActive: true, isActive: true }, locks: { request: (n, a, b) => Promise.resolve().then(() => (b ?? a)({ name: n, mode: 'exclusive' })), query: () => Promise.resolve({ held: [], pending: [] }) }, storage: { estimate: () => Promise.resolve({ usage: 0, quota: 5e6 }), persist: () => Promise.resolve(false), persisted: () => Promise.resolve(false) }, geolocation: { getCurrentPosition: (_, f) => { setTimeout(() => f?.({ code: 1, message: 'nicht erlaubt', PERMISSION_DENIED: 1 }), 0); }, watchPosition: () => 0, clearWatch() {} }, doNotTrack: '1', sendBeacon: () => true, clipboard: { writeText: () => Promise.reject(new Error('NotAllowedError')) } },
  screen: { get width() { return G.innerWidth; }, get height() { return G.innerHeight; }, availWidth: 1280, availHeight: 800, availLeft: 0, availTop: 0, colorDepth: 24, pixelDepth: 24, orientation: { type: 'landscape-primary', angle: 0, addEventListener() {}, removeEventListener() {} } },
  localStorage: storage('local'), sessionStorage: storage('session'),
  performance: { now: () => h('now'), timeOrigin: Date.now(), mark: (name, o) => ({ name, entryType: 'mark', startTime: o?.startTime ?? h('now'), duration: 0, detail: o?.detail ?? null }), measure: name => ({ name, entryType: 'measure', startTime: 0, duration: 0, detail: null }), clearMarks() {}, clearMeasures() {}, clearResourceTimings() {}, setResourceTimingBufferSize() {}, addEventListener() {}, removeEventListener() {}, toJSON: () => ({}), getEntries: () => [], getEntriesByType: t => t === 'navigation' ? [{ name: location.href, entryType: 'navigation', type: 'navigate', startTime: 0, duration: h('now'), responseStart: 1, responseEnd: 2, domInteractive: 3, domContentLoadedEventEnd: 4, loadEventEnd: 5, transferSize: 1, encodedBodySize: 1, decodedBodySize: 1 }] : [], getEntriesByName: () => [], timing: { navigationStart: Date.now(), fetchStart: Date.now(), responseStart: Date.now(), domLoading: Date.now(), loadEventEnd: 0 }, navigation: { type: 0, redirectCount: 0 } },
  getComputedStyle: el => camelStyle(el), matchMedia: q => ({ matches: h('media', String(q)), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, onchange: null }),
  scrollTo: (x, y) => h('scroll', typeof x === 'object' ? x.top ?? 0 : +y || 0), scrollBy: (x, y) => h('scroll', G.scrollY + (typeof x === 'object' ? x.top ?? 0 : +y || 0)),
  alert: m => { h('dialog', 'alert', String(m ?? '')); }, confirm: m => { h('dialog', 'confirm', String(m ?? '')); return false; }, prompt: m => { h('dialog', 'prompt', String(m ?? '')); return null; },
  open: u => { h('open', String(u)); return null; }, close() {}, print() {}, focus() {}, blur() {}, stop() {}, postMessage: d => setTimeout(() => { const e = new Event('message'); e.data = d; e.origin = location.origin; e.source = G; G.dispatchEvent(e); }, 0),
  getSelection: () => selection,
  btoa: s => { s = String(s); const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c > 255) throw new DOMException('Zeichen außerhalb von Latin-1', 'InvalidCharacterError'); b[i] = c; } return base64(b); }, atob: s => { try { return latin1(bytesOf64(String(s))); } catch { throw new DOMException('Text ist nicht richtig kodiert', 'InvalidCharacterError'); } }, structuredClone: v => copy(v, new Map()),
  crypto: { getRandomValues: a => { const r = J(h('random', a.byteLength)); new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(r); return a; }, randomUUID: () => h('uuid'), subtle },
  CSS: { supports: (p, v) => h('supports', v === undefined ? p : p + ': ' + v), escape: s => String(s).replace(/^-?\d/, c => (c.length > 1 ? '-' : '') + '\\3' + c.at(-1) + ' ').replace(/[^\w\u0080-\uffff\\ -]/g, c => '\\' + c) },
  Image: function (w, k) { const i = document.createElement('img'); if (w) i.width = w; if (k) i.height = k; return i; },
  customElements,
});
Object.defineProperty(G, 'location', { configurable: false, get: () => location, set: v => { location.href = v; } });
def(G, { Event, CustomEvent, UIEvent, MouseEvent, PointerEvent, WheelEvent, KeyboardEvent, InputEvent, FocusEvent, EventTarget, Node, CharacterData, Text, Comment, DocumentFragment, Element, HTMLElement, SVGElement, Document, HTMLDocument: Document, Window: function Window() {}, DOMTokenList, DOMRect, URL, URLSearchParams, Headers, Request, Response, FormData, XMLHttpRequest, XMLHttpRequestEventTarget, AbortController, AbortSignal, MutationObserver, ResizeObserver, IntersectionObserver, PerformanceObserver, HTMLAnchorElement, HTMLLinkElement, HTMLScriptElement, HTMLImageElement, HTMLFormElement, HTMLInputElement, HTMLTextAreaElement, HTMLButtonElement, HTMLSelectElement, HTMLOptionElement, HTMLTemplateElement, HTMLCanvasElement, HTMLIFrameElement, HTMLStyleElement, HTMLDialogElement, HTMLSlotElement, HTMLMediaElement, HTMLVideoElement, HTMLAudioElement, HTMLTableElement, HTMLTableRowElement, HTMLUnknownElement, HTMLTrackElement, TextTrack, NodeList, HTMLCollection, ...MORE_CLASSES, ...EXPORTS });
for (const [k, t] of [['Audio', 'audio'], ['Option', 'option']]) def(G, { [k]: function (a, b) { const e = document.createElement(t); if (a !== undefined) { if (t === 'audio') e.setAttribute('src', a); else { e.text = a; if (b !== undefined) e.value = b; } } return e; } });
for (const C of [Node, Node.prototype]) Object.assign(C, { DOCUMENT_POSITION_DISCONNECTED: 1, DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_CONTAINS: 8, DOCUMENT_POSITION_CONTAINED_BY: 16, CDATA_SECTION_NODE: 4, PROCESSING_INSTRUCTION_NODE: 7, DOCUMENT_TYPE_NODE: 10, ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 });
Object.assign(Node, { ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 });

// Einstiegspunkte für den Host
const KIND = { click: PointerEvent, dblclick: MouseEvent, mousedown: MouseEvent, mouseup: MouseEvent, mousemove: MouseEvent, mouseover: MouseEvent, mouseout: MouseEvent, contextmenu: MouseEvent, pointerdown: PointerEvent, pointerup: PointerEvent, wheel: WheelEvent, keydown: KeyboardEvent, keyup: KeyboardEvent, keypress: KeyboardEvent, input: InputEvent, focus: FocusEvent, blur: FocusEvent };
def(G, {
  __dispatch(node, type, init) { const t = node ? wrap(node) : G; const e = new (KIND[type] || Event)(type, KIND[type] ? { composed: true, view: G, ...init } : init); if (init) for (const k of ['state', 'oldURL', 'newURL']) if (k in init) e[k] = init[k]; e.isTrusted = true; return t.dispatchEvent(e); },
  __repl(code) { const v = (0, eval)(code); G.$_ = v; return show(v, typeof v === 'string' ? 1 : 0); },
  // Elemente mit id sind als globale Namen erreichbar (Altlast, aber verbreitet).
  __names(ids) { for (const k of ids) if (!(k in G)) Object.defineProperty(G, k, { configurable: true, get: () => document.getElementById(k) ?? undefined, set: v => Object.defineProperty(G, k, { value: v, writable: true, enumerable: true, configurable: true }) }); },
  __select(node) { G.$0 = wrap(node); },
});
})()`;
