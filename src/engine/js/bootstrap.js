// Läuft INNERHALB von QuickJS. Baut DOM- und Web-APIs auf __h(op, …) auf.
export const BOOTSTRAP = String.raw`(() => {
'use strict';
const h = globalThis.__h; delete globalThis.__h;
const J = s => s == null ? null : JSON.parse(s);
const G = globalThis;
const def = (o, props) => { for (const k of Reflect.ownKeys(props)) { const d = Object.getOwnPropertyDescriptor(props, k); d.enumerable = false; d.configurable = true; Object.defineProperty(o, k, d); } };

// ---- Ereignisse ----
class Event {
  constructor(type, o = {}) { this.type = String(type); this.bubbles = !!o.bubbles; this.cancelable = !!o.cancelable; this.composed = !!o.composed; this.defaultPrevented = false; this.target = this.currentTarget = null; this.eventPhase = 0; this.timeStamp = h('now'); this.isTrusted = false; }
  preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  stopPropagation() { this._stop = true; }
  stopImmediatePropagation() { this._stop = this._now = true; }
  composedPath() { return this._path || []; }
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
    if (!fn) return;
    const capture = typeof o === 'object' && o ? !!o.capture : !!o;
    const list = (this[L] ??= {})[type] ??= [];
    if (list.some(l => l.fn === fn && l.capture === capture)) return;
    const l = { fn, capture, once: !!o?.once };
    list.push(l);
    if (o?.signal) o.signal.addEventListener('abort', () => this.removeEventListener(type, fn, o));
  }
  removeEventListener(type, fn, o) {
    const capture = typeof o === 'object' && o ? !!o.capture : !!o;
    const list = this[L]?.[type];
    if (list) this[L][type] = list.filter(l => l.fn !== fn || l.capture !== capture);
  }
  dispatchEvent(ev) {
    const path = [];
    for (let n = this; n; n = n instanceof Node ? n.parentNode ?? (n === document ? G : null) : null) path.push(n);
    ev.target ??= this; ev._path = path; ev._stop = ev._now = false;
    const run = (t, phase) => {
      if (ev._stop) return;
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
    for (let i = path.length - 1; i > 0; i--) run(path[i], 1);
    run(this, 2);
    if (ev.bubbles) for (let i = 1; i < path.length; i++) run(path[i], 3);
    ev.currentTarget = null; ev.eventPhase = 0;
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
const cache = new Map();
const wrap = d => {
  d = typeof d === 'string' ? J(d) : d;
  if (!d) return null;
  let n = cache.get(d.id);
  if (!n) {
    const C = d.t === 1 ? byTag(d.tag) : d.t === 3 ? Text : d.t === 8 ? Comment : d.t === 9 ? Document : d.t === 11 ? DocumentFragment : Node;
    n = Object.create(C.prototype);
    Object.defineProperty(n, '_', { value: d.id });
    if (d.t === 1) Object.defineProperty(n, '_t', { value: d.tag });
    Object.defineProperty(n, 'nodeType', { value: d.t });
    cache.set(d.id, n);
  }
  return n;
};
const list = s => J(s).map(wrap);
const nodeList = a => { def(a, { item: i => a[i] ?? null, namedItem: k => a.find(e => e.id === k || e.getAttribute('name') === k) ?? null }); return a; };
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
  set textContent(v) { h('setText', this._, v == null ? '' : String(v)); }
  get nodeValue() { return this.nodeType === 3 || this.nodeType === 8 ? h('text', this._) : null; }
  set nodeValue(v) { if (this.nodeType === 3 || this.nodeType === 8) h('setText', this._, String(v)); }
  hasChildNodes() { return !!this.firstChild; }
  contains(o) { return !!o && h('contains', this._, o._); }
  insertBefore(n, ref) {
    if (!(n instanceof Node)) throw new TypeError('Argument 1 ist kein Node');
    const scripts = n.nodeType === 11 ? n.querySelectorAll('script') : n._t === 'script' ? [n] : [];
    h('insert', this._, n._, ref ? ref._ : 0);
    for (const s of scripts) h('script', s._);
    return n;
  }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { if (n.parentNode !== this) throw new Error('NotFoundError: kein Kind dieses Knotens'); h('remove', n._); return n; }
  replaceChild(n, old) { this.insertBefore(n, old); h('remove', old._); return old; }
  cloneNode(deep) { return wrap(h('clone', this._, !!deep)); }
  getRootNode() { let n = this; while (n.parentNode) n = n.parentNode; return n; }
  isSameNode(o) { return this === o; }
  normalize() {}
  compareDocumentPosition(o) { return h('compare', this._, o._); }
}
const ParentNode = {
  get children() { return nodeList(list(h('children', this._, true))); },
  get firstElementChild() { return this.children[0] ?? null; },
  get lastElementChild() { return this.children.at(-1) ?? null; },
  get childElementCount() { return this.children.length; },
  querySelector(s) { return wrap(h('query', this._, String(s), false)); },
  querySelectorAll(s) { return nodeList(list(h('query', this._, String(s), true))); },
  getElementsByTagName(t) { return this.querySelectorAll(t); },
  getElementsByClassName(c) { return this.querySelectorAll(c.trim().split(/\s+/).map(x => '.' + x).join('')); },
  append(...n) { for (const x of n) this.appendChild(conv(x)); },
  prepend(...n) { const f = this.firstChild; for (const x of n) this.insertBefore(conv(x), f); },
  replaceChildren(...n) { this.textContent = ''; this.append(...n); },
};
const ChildNode = {
  remove() { h('remove', this._); },
  before(...n) { const p = this.parentNode; if (p) for (const x of n) p.insertBefore(conv(x), this); },
  after(...n) { const p = this.parentNode, r = this.nextSibling; if (p) for (const x of n) p.insertBefore(conv(x), r); },
  replaceWith(...n) { this.before(...n); this.remove(); },
  get nextElementSibling() { return wrap(h('sibling', this._, 1, true)); },
  get previousElementSibling() { return wrap(h('sibling', this._, -1, true)); },
};
class CharacterData extends Node { get data() { return h('text', this._); } set data(v) { h('setText', this._, String(v)); } get length() { return this.data.length; } }
class Text extends CharacterData { constructor(t = '') { super(); return wrap(h('create', 3, String(t))); } }
class Comment extends CharacterData {}
class DocumentFragment extends Node { constructor() { super(); return wrap(h('create', 11, '')); } }
def(CharacterData.prototype, ChildNode); def(DocumentFragment.prototype, ParentNode);

const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
function styleProxy(el) {
  const read = () => { const m = new Map(); for (const [k, v] of J(h('inline', el._))) m.set(k, v); return m; };
  const write = m => h('setAttr', el._, 'style', [...m].map(([k, v]) => k + ': ' + v).join('; '));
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
  get tagName() { return this._t.toUpperCase(); } get localName() { return this._t; }
  get namespaceURI() { return this._t === 'svg' ? 'http://www.w3.org/2000/svg' : 'http://www.w3.org/1999/xhtml'; }
  getAttribute(n) { return h('attr', this._, String(n).toLowerCase()); }
  setAttribute(n, v) { h('setAttr', this._, String(n).toLowerCase(), String(v)); }
  removeAttribute(n) { h('setAttr', this._, String(n).toLowerCase(), null); }
  hasAttribute(n) { return this.getAttribute(n) !== null; }
  toggleAttribute(n, f) { const on = f ?? !this.hasAttribute(n); on ? this.setAttribute(n, '') : this.removeAttribute(n); return on; }
  getAttributeNS(_, n) { return this.getAttribute(n); } setAttributeNS(_, n, v) { this.setAttribute(n, v); }
  getAttributeNames() { return J(h('attrs', this._)).map(a => a[0]); }
  get attributes() { return nodeList(J(h('attrs', this._)).map(([name, value]) => ({ name, value, nodeName: name, nodeValue: value }))); }
  get id() { return this.getAttribute('id') || ''; } set id(v) { this.setAttribute('id', v); }
  get className() { return this.getAttribute('class') || ''; } set className(v) { this.setAttribute('class', v); }
  get classList() { return this._cl ?? (Object.defineProperty(this, '_cl', { value: new DOMTokenList(this, 'class') }), this._cl); }
  get dataset() { const el = this; return new Proxy({}, { get: (_, k) => typeof k === 'string' ? el.getAttribute('data-' + kebab(k)) ?? undefined : undefined, set: (_, k, v) => { el.setAttribute('data-' + kebab(k), v); return true; }, deleteProperty: (_, k) => { el.removeAttribute('data-' + kebab(k)); return true; }, has: (_, k) => el.hasAttribute('data-' + kebab(k)), ownKeys: () => el.getAttributeNames().filter(n => n.startsWith('data-')).map(n => camel(n.slice(5))), getOwnPropertyDescriptor: (_, k) => ({ enumerable: true, configurable: true, value: el.getAttribute('data-' + kebab(k)) }) }); }
  get style() { return this._st ?? (Object.defineProperty(this, '_st', { value: styleProxy(this) }), this._st); } set style(v) { this.setAttribute('style', v); }
  get innerHTML() { return h('html', this._, false); } set innerHTML(v) { __names(J(h('setHtml', this._, String(v ?? '')))); }
  get outerHTML() { return h('html', this._, true); } set outerHTML(v) { this.insertAdjacentHTML('beforebegin', v); this.remove(); }
  get innerText() { return h('innerText', this._); } set innerText(v) { this.textContent = v; }
  insertAdjacentHTML(p, s) { __names(J(h('adjacent', this._, p.toLowerCase(), String(s)))); }
  insertAdjacentElement(p, e) { ({ beforebegin: () => this.before(e), afterbegin: () => this.prepend(e), beforeend: () => this.append(e), afterend: () => this.after(e) })[p.toLowerCase()](); return e; }
  insertAdjacentText(p, t) { this.insertAdjacentElement(p, document.createTextNode(t)); }
  matches(s) { return h('matches', this._, String(s)); }
  closest(s) { for (let e = this; e; e = e.parentElement) if (e.matches(s)) return e; return null; }
  getBoundingClientRect() { return new DOMRect(...J(h('rect', this._))); }
  getClientRects() { return [this.getBoundingClientRect()]; }
  get offsetWidth() { return Math.round(this.getBoundingClientRect().width); } get offsetHeight() { return Math.round(this.getBoundingClientRect().height); }
  get offsetTop() { return Math.round(this.getBoundingClientRect().top + G.scrollY); } get offsetLeft() { return Math.round(this.getBoundingClientRect().left); }
  get offsetParent() { return document.body; }
  get clientWidth() { return this === document.documentElement ? G.innerWidth : this.offsetWidth; } get clientHeight() { return this === document.documentElement ? G.innerHeight : this.offsetHeight; }
  get scrollWidth() { return this.clientWidth; } get scrollHeight() { return this === document.documentElement || this === document.body ? h('docHeight') : this.clientHeight + h('scrollMax', this._); }
  get scrollTop() { return this === document.documentElement ? G.scrollY : h('scrollTop', this._, null); } set scrollTop(v) { this === document.documentElement ? G.scrollTo(0, v) : h('scrollTop', this._, +v || 0); }
  get scrollLeft() { return 0; } set scrollLeft(v) {}
  scrollIntoView() { h('scrollIntoView', this._); } scrollTo(x, y) { this.scrollTop = typeof x === 'object' ? x.top ?? 0 : y; }
  focus() { h('focus', this._); } blur() { h('focus', 0); } click() { h('click', this._); }
  get hidden() { return this.hasAttribute('hidden'); } set hidden(v) { this.toggleAttribute('hidden', !!v); }
  get tabIndex() { return +(this.getAttribute('tabindex') ?? -1); } set tabIndex(v) { this.setAttribute('tabindex', v); }
  attachShadow() { throw new Error('NotSupportedError: Shadow DOM wird nicht unterstützt'); }
  animate() { return { finished: Promise.resolve(), cancel() {}, play() {}, pause() {}, addEventListener() {} }; }
  setPointerCapture() {} releasePointerCapture() {}
}
def(Element.prototype, ParentNode); def(Element.prototype, ChildNode); onProps(Element.prototype);
class HTMLElement extends Element {}
class SVGElement extends Element {}
const reflect = (C, names, kind) => { for (const n of names) { const [p, a] = n.split(':'); const attr = a || p.toLowerCase(); Object.defineProperty(C.prototype, p, { configurable: true, get() { const v = this.getAttribute(attr); return kind === 'bool' ? v !== null : kind === 'url' ? (v === null ? '' : h('resolve', v)) : kind === 'num' ? parseInt(v) || 0 : v ?? ''; }, set(v) { kind === 'bool' ? this.toggleAttribute(attr, !!v) : this.setAttribute(attr, v); } }); } };
reflect(HTMLElement, ['title', 'lang', 'dir', 'name', 'type', 'rel', 'target', 'alt', 'placeholder', 'htmlFor:for', 'content', 'media', 'method']);
reflect(HTMLElement, ['disabled', 'required', 'multiple', 'autofocus', 'open', 'async', 'defer', 'noModule', 'draggable', 'defaultChecked:checked'], 'bool');
class HTMLAnchorElement extends HTMLElement { toString() { return this.href; } }
reflect(HTMLAnchorElement, ['href'], 'url');
for (const k of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin']) Object.defineProperty(HTMLAnchorElement.prototype, k, { configurable: true, get() { return this.href ? new URL(this.href)[k] : ''; } });
class HTMLLinkElement extends HTMLElement {} reflect(HTMLLinkElement, ['href'], 'url');
class HTMLScriptElement extends HTMLElement { get text() { return this.textContent; } set text(v) { this.textContent = v; } } reflect(HTMLScriptElement, ['src'], 'url');
class HTMLImageElement extends HTMLElement { get complete() { return J(h('image', this._))[2]; } get naturalWidth() { return J(h('image', this._))[0]; } get naturalHeight() { return J(h('image', this._))[1]; } get width() { return this.offsetWidth; } set width(v) { this.setAttribute('width', v); } get height() { return this.offsetHeight; } set height(v) { this.setAttribute('height', v); } decode() { return Promise.resolve(); } }
reflect(HTMLImageElement, ['src'], 'url');
class HTMLFormElement extends HTMLElement { get elements() { return this.querySelectorAll('input,select,textarea,button'); } submit() { h('submit', this._); } requestSubmit() { if (this.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))) h('submit', this._); } reset() { h('reset', this._); } } reflect(HTMLFormElement, ['action'], 'url');
class FormControl extends HTMLElement { get value() { return h('value', this._, null); } set value(v) { h('value', this._, v == null ? '' : String(v)); } get form() { return this.closest('form'); } select() { this.focus(); } setSelectionRange() {} checkValidity() { return !this.required || !!this.value; } reportValidity() { return this.checkValidity(); } setCustomValidity() {} get defaultValue() { return this.getAttribute('value') || ''; } get labels() { return this.id ? document.querySelectorAll('label[for="' + this.id + '"]') : []; } }
class HTMLInputElement extends FormControl { get type() { return (this.getAttribute('type') || 'text').toLowerCase(); } set type(v) { this.setAttribute('type', v); } get checked() { return h('checked', this._, null); } set checked(v) { h('checked', this._, !!v); } get valueAsNumber() { return parseFloat(this.value); } }
class HTMLTextAreaElement extends FormControl {} class HTMLButtonElement extends FormControl { get value() { return this.getAttribute('value') || ''; } set value(v) { this.setAttribute('value', v); } get type() { return this.getAttribute('type') || 'submit'; } set type(v) { this.setAttribute('type', v); } }
class HTMLSelectElement extends FormControl { get options() { return this.querySelectorAll('option'); } get selectedIndex() { return h('selected', this._, null); } set selectedIndex(i) { h('selected', this._, +i); } get selectedOptions() { const o = this.options[this.selectedIndex]; return o ? [o] : []; } add(o) { this.appendChild(o); } }
class HTMLOptionElement extends HTMLElement { get value() { return this.getAttribute('value') ?? this.textContent.trim(); } set value(v) { this.setAttribute('value', v); } get text() { return this.textContent.trim(); } set text(v) { this.textContent = v; } get selected() { return this.closest('select')?.selectedOptions[0] === this; } set selected(v) { const s = this.closest('select'); if (v && s) s.selectedIndex = [...s.options].indexOf(this); } get index() { return [...(this.closest('select')?.options || [])].indexOf(this); } }
class HTMLTemplateElement extends HTMLElement { get content() { const f = document.createDocumentFragment(); for (const c of this.childNodes) f.appendChild(c.cloneNode(true)); return f; } }
class HTMLCanvasElement extends HTMLElement { getContext() { return null; } } class HTMLIFrameElement extends HTMLElement { get contentWindow() { return null; } get contentDocument() { return null; } }
const TAGS = { a: HTMLAnchorElement, area: HTMLAnchorElement, link: HTMLLinkElement, script: HTMLScriptElement, img: HTMLImageElement, form: HTMLFormElement, input: HTMLInputElement, textarea: HTMLTextAreaElement, button: HTMLButtonElement, select: HTMLSelectElement, option: HTMLOptionElement, template: HTMLTemplateElement, canvas: HTMLCanvasElement, iframe: HTMLIFrameElement, svg: SVGElement };
const byTag = t => Object.hasOwn(TAGS, t) ? TAGS[t] : HTMLElement;

class Document extends Node {
  get documentElement() { return this.children[0] ?? null; }
  get head() { return this.documentElement?.children.find(e => e._t === 'head') ?? null; } get body() { return this.documentElement?.children.find(e => e._t === 'body') ?? null; }
  getElementById(i) { return wrap(h('byId', String(i))); } getElementsByName(n) { return this.querySelectorAll('[name="' + n + '"]'); }
  createElement(t) { return wrap(h('create', 1, String(t).toLowerCase())); } createElementNS(_, t) { return this.createElement(t); }
  createTextNode(t) { return wrap(h('create', 3, String(t))); } createComment(t) { return wrap(h('create', 8, String(t))); } createDocumentFragment() { return wrap(h('create', 11, '')); }
  createEvent() { return new CustomEvent(''); } importNode(n, d) { return n.cloneNode(d); }
  createRange() { return { selectNodeContents() {}, setStart() {}, setEnd() {}, collapse() {}, getBoundingClientRect: () => new DOMRect(), createContextualFragment: s => { const t = document.createElement('div'); t.innerHTML = s; const f = document.createDocumentFragment(); f.append(...t.childNodes); return f; } }; }
  get title() { return h('title', null); } set title(v) { h('title', String(v)); }
  get cookie() { return h('cookie', null); } set cookie(v) { h('cookie', String(v)); }
  get readyState() { return h('ready'); } get URL() { return location.href; } get documentURI() { return location.href; } get baseURI() { return h('resolve', ''); } get domain() { return location.hostname; } get referrer() { return ''; }
  get location() { return location; } set location(v) { location.href = v; } get defaultView() { return G; }
  get activeElement() { return wrap(h('active')) ?? this.body; } hasFocus() { return true; }
  get forms() { return this.querySelectorAll('form'); } get images() { return this.querySelectorAll('img'); } get links() { return this.querySelectorAll('a[href]'); } get scripts() { return this.querySelectorAll('script'); }
  get currentScript() { return wrap(h('currentScript')); } get visibilityState() { return 'visible'; } get hidden() { return false; } get compatMode() { return 'CSS1Compat'; } get characterSet() { return 'UTF-8'; } get contentType() { return 'text/html'; } get styleSheets() { return []; }
  write(...s) { const c = this.currentScript; c ? c.insertAdjacentHTML('afterend', s.join('')) : this.body.insertAdjacentHTML('beforeend', s.join('')); } writeln(...s) { this.write(...s, '\n'); } open() {} close() {}
  elementFromPoint(x, y) { return wrap(h('fromPoint', +x, +y)); } execCommand() { return false; }
}
def(Document.prototype, ParentNode); onProps(Document.prototype);
const document = wrap(h('document'));
document.implementation = { hasFeature: () => true, createHTMLDocument: t => { const root = document.createElement('html'), head = document.createElement('head'), body = document.createElement('body'); root.append(head, body); return { documentElement: root, head, body, title: t || '', implementation: document.implementation, createElement: n => document.createElement(n), createTextNode: s => document.createTextNode(s), createDocumentFragment: () => document.createDocumentFragment(), querySelector: s => root.querySelector(s), querySelectorAll: s => root.querySelectorAll(s) }; } };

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
  toString() { return this.href; } toJSON() { return this.href; } static canParse(u, b) { try { new URL(u, b); return true; } catch { return false; } } static createObjectURL() { throw new Error('NotSupportedError: Blob-URLs'); } static revokeObjectURL() {}
}
for (const k of ['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'username', 'password']) Object.defineProperty(URL.prototype, k, { configurable: true, get() { return this._p[k]; }, set(v) { this._set(k, v); } });
const location = { assign: u => h('navigate', String(u), false), replace: u => h('navigate', String(u), true), reload: () => h('navigate', null, true), toString: () => location.href, get ancestorOrigins() { return []; } };
for (const k of ['href', 'origin', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) Object.defineProperty(location, k, { enumerable: true, get: () => J(h('url', h('location'), null))[k], set: v => h('navigate', k === 'href' ? String(v) : J(h('urlSet', h('location'), k, String(v))).href, false) });

// ---- Zeitgeber ----
let next = 1; const timers = new Map();
const timer = (f, ms, args, repeat) => { const id = next++; timers.set(id, { f, args, repeat }); h('timer', id, Math.max(0, +ms || 0), repeat); return id; };
G.setTimeout = (f, ms, ...a) => timer(f, ms, a, false); G.setInterval = (f, ms, ...a) => timer(f, ms, a, true);
G.clearTimeout = G.clearInterval = G.cancelAnimationFrame = G.cancelIdleCallback = id => { if (timers.delete(id)) h('clearTimer', id); };
G.requestAnimationFrame = f => timer(() => f(h('now')), 16, [], false); G.requestIdleCallback = f => timer(() => f({ didTimeout: false, timeRemaining: () => 10 }), 1, [], false);
def(G, { __timer(id) { const t = timers.get(id); if (!t) return; if (!t.repeat) timers.delete(id); typeof t.f === 'function' ? t.f(...t.args) : (0, eval)(String(t.f)); } });
G.queueMicrotask = f => { Promise.resolve().then(f).catch(report); };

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
class Response { constructor(b, i = {}) { this._b = b ?? ''; this.status = i.status ?? 200; this.statusText = i.statusText ?? ''; this.ok = this.status >= 200 && this.status < 300; this.headers = new Headers(i.headers); this.url = i.url ?? ''; this.bodyUsed = false; this.type = 'basic'; this.redirected = false; } async text() { this.bodyUsed = true; return this._b; } async json() { this.bodyUsed = true; return JSON.parse(this._b); } clone() { return new Response(this._b, this); } }
class Request { constructor(u, o = {}) { this.url = h('resolve', String(u.url ?? u)); Object.assign(this, { method: 'GET' }, o); this.headers = new Headers(o.headers); } }
class FormData { constructor(f) { this._l = f ? J(h('formData', f._)) : []; } append(k, v) { this._l.push([k, String(v)]); } set(k, v) { this.delete(k); this.append(k, v); } get(k) { return this._l.find(e => e[0] === k)?.[1] ?? null; } getAll(k) { return this._l.filter(e => e[0] === k).map(e => e[1]); } has(k) { return this._l.some(e => e[0] === k); } delete(k) { this._l = this._l.filter(e => e[0] !== k); } entries() { return this._l[Symbol.iterator](); } [Symbol.iterator]() { return this.entries(); } forEach(f) { this._l.forEach(([k, v]) => f(v, k, this)); } }
const pending = new Map(); let reqId = 1;
G.fetch = (u, o = {}) => new Promise((ok, no) => {
  if (u instanceof Request) { o = { ...u, ...o }; u = u.url; }
  if (o.signal?.aborted) { const e = new Error('Abgebrochen'); e.name = 'AbortError'; return no(e); }
  const hd = new Headers(o.headers); let body = o.body ?? null;
  if (body instanceof FormData) body = new URLSearchParams(body._l);
  if (body instanceof URLSearchParams) { if (!hd.has('content-type')) hd.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8'); body = body.toString(); }
  const id = reqId++; pending.set(id, { ok, no });
  o.signal?.addEventListener('abort', () => { if (pending.delete(id)) { const e = new Error('Abgebrochen'); e.name = 'AbortError'; no(e); } });
  h('fetch', id, String(u), JSON.stringify({ method: (o.method || 'GET').toUpperCase(), headers: Object.fromEntries(hd), body: body === null ? null : String(body), credentials: o.credentials }));
});
def(G, { __fetched(id, r) { const p = pending.get(id); if (!p) return; pending.delete(id); r.error ? p.no(new TypeError(r.error)) : p.ok(new Response(r.body, r)); } });
class XMLHttpRequest extends EventTarget {
  constructor() { super(); this.readyState = 0; this.status = 0; this.statusText = ''; this.responseText = ''; this.response = null; this.responseType = ''; this._h = {}; }
  open(m, u) { this._m = m; this._u = u; this.readyState = 1; } setRequestHeader(k, v) { this._h[k] = v; } getResponseHeader(k) { return this._r?.headers.get(k) ?? null; } getAllResponseHeaders() { return this._r ? [...this._r.headers].map(([k, v]) => k + ': ' + v).join('\r\n') : ''; } abort() { this._x = true; } overrideMimeType() {}
  send(b) { const fire = t => { if (this._x) return; const e = new Event(t); e.target = this; this.dispatchEvent(e); this['on' + t]?.call(this, e); };
    fetch(this._u, { method: this._m, headers: this._h, body: b }).then(async r => { this._r = r; this.status = r.status; this.statusText = r.statusText; this.responseURL = r.url; this.responseText = await r.text(); try { this.response = this.responseType === 'json' ? JSON.parse(this.responseText) : this.responseText; } catch { this.response = null; } this.readyState = 4; fire('readystatechange'); fire('load'); fire('loadend'); }, () => { this.readyState = 4; fire('readystatechange'); fire('error'); fire('loadend'); }); }
}
class AbortSignal extends EventTarget { constructor() { super(); this.aborted = false; } } class AbortController { constructor() { this.signal = new AbortSignal(); } abort() { if (this.signal.aborted) return; this.signal.aborted = true; this.signal.dispatchEvent(new Event('abort')); } }

// ---- Speicher ----
const storage = area => new Proxy({ getItem: k => h('storage', area, 'get', String(k), null), setItem: (k, v) => { h('storage', area, 'set', String(k), String(v)); }, removeItem: k => { h('storage', area, 'del', String(k), null); }, clear: () => { h('storage', area, 'clear', '', null); }, key: i => J(h('storage', area, 'keys', '', null))[i] ?? null }, {
  get(t, k) { if (typeof k !== 'string') return undefined; if (k === 'length') return J(h('storage', area, 'keys', '', null)).length; return k in t ? t[k] : t.getItem(k) ?? undefined; }, set(t, k, v) { t.setItem(k, v); return true; }, deleteProperty(t, k) { t.removeItem(k); return true; }, ownKeys: () => J(h('storage', area, 'keys', '', null)), getOwnPropertyDescriptor: (t, k) => ({ enumerable: true, configurable: true, writable: true, value: h('storage', area, 'get', String(k), null) }) });

// ---- Fenster ----
class Observer { constructor(f) { this._f = f; } disconnect() {} unobserve() {} takeRecords() { return []; } observe() {} }
class MutationObserver extends Observer {} class PerformanceObserver extends Observer { static supportedEntryTypes = []; }
class ResizeObserver extends Observer { observe(t) { setTimeout(() => this._f([{ target: t, contentRect: t.getBoundingClientRect() }], this), 0); } }
class IntersectionObserver extends Observer { observe(t) { setTimeout(() => this._f([{ target: t, isIntersecting: true, intersectionRatio: 1, boundingClientRect: t.getBoundingClientRect() }], this), 0); } }
for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent']) def(G, { [k]: EventTarget.prototype[k] });
onProps(G);
const dims = { innerWidth: 0, innerHeight: 1, outerWidth: 0, outerHeight: 1, scrollX: 2, scrollY: 3, pageXOffset: 2, pageYOffset: 3, devicePixelRatio: 4 };
for (const k in dims) Object.defineProperty(G, k, { configurable: true, get: () => J(h('view'))[dims[k]], set(v) { Object.defineProperty(G, k, { value: v, writable: true, configurable: true }); } });
let state = null;
const push = rep => (s, _, u) => { state = s; h('pushState', u == null ? null : String(u), rep); };
const camelStyle = el => new Proxy({ getPropertyValue: k => h('computed', el._, k) }, { get: (t, k) => typeof k !== 'string' ? undefined : k in t ? t[k] : h('computed', el._, k === 'cssFloat' ? 'float' : kebab(k)) });
const LANG = h('lang');
Object.assign(G, {
  window: G, self: G, top: G, parent: G, frames: G, document, name: '', closed: false, opener: null, length: 0,
  history: { get length() { return 1; }, get state() { return state; }, pushState: push(false), replaceState: push(true), back: () => h('go', -1), forward: () => h('go', 1), go: n => h('go', +n || 0), scrollRestoration: 'auto' },
  navigator: { userAgent: h('ua'), appVersion: '5.0', appName: 'Netscape', product: 'Gecko', vendor: '', platform: 'Win32', language: LANG, languages: [LANG], onLine: true, cookieEnabled: true, hardwareConcurrency: 4, maxTouchPoints: 0, plugins: [], doNotTrack: '1', sendBeacon: () => true, clipboard: { writeText: () => Promise.reject(new Error('NotAllowedError')) } },
  screen: { get width() { return G.innerWidth; }, get height() { return G.innerHeight; }, availWidth: 1280, availHeight: 800, colorDepth: 24 },
  localStorage: storage('local'), sessionStorage: storage('session'),
  performance: { now: () => h('now'), timeOrigin: Date.now(), mark() {}, measure() {}, getEntriesByType: () => [], getEntriesByName: () => [], timing: { navigationStart: Date.now() } },
  getComputedStyle: el => camelStyle(el), matchMedia: q => ({ matches: h('media', String(q)), media: q, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null }),
  scrollTo: (x, y) => h('scroll', typeof x === 'object' ? x.top ?? 0 : +y || 0), scrollBy: (x, y) => h('scroll', G.scrollY + (typeof x === 'object' ? x.top ?? 0 : +y || 0)),
  alert: m => { h('dialog', 'alert', String(m ?? '')); }, confirm: m => { h('dialog', 'confirm', String(m ?? '')); return false; }, prompt: m => { h('dialog', 'prompt', String(m ?? '')); return null; },
  open: u => { h('open', String(u)); return null; }, close() {}, print() {}, focus() {}, blur() {}, stop() {}, postMessage: d => setTimeout(() => { const e = new Event('message'); e.data = d; e.origin = location.origin; e.source = G; G.dispatchEvent(e); }, 0),
  getSelection: () => ({ toString: () => h('selection'), rangeCount: 0, removeAllRanges() {}, addRange() {}, isCollapsed: true }),
  btoa: s => h('b64', String(s), true), atob: s => h('b64', String(s), false), structuredClone: v => JSON.parse(JSON.stringify(v)),
  crypto: { getRandomValues: a => { const r = J(h('random', a.byteLength)); new Uint8Array(a.buffer, a.byteOffset, a.byteLength).set(r); return a; }, randomUUID: () => h('uuid') },
  CSS: { supports: (p, v) => h('supports', v === undefined ? p : p + ': ' + v), escape: s => String(s).replace(/[^\w-]/g, c => '\\' + c) },
  Image: function (w, k) { const i = document.createElement('img'); if (w) i.width = w; if (k) i.height = k; return i; },
  customElements: { define() {}, get: () => undefined, whenDefined: () => new Promise(() => {}) },
});
Object.defineProperty(G, 'location', { configurable: false, get: () => location, set: v => { location.href = v; } });
def(G, { Event, CustomEvent, UIEvent, MouseEvent, PointerEvent, WheelEvent, KeyboardEvent, InputEvent, FocusEvent, EventTarget, Node, CharacterData, Text, Comment, DocumentFragment, Element, HTMLElement, SVGElement, Document, HTMLDocument: Document, Window: function Window() {}, DOMTokenList, DOMRect, URL, URLSearchParams, Headers, Request, Response, FormData, XMLHttpRequest, AbortController, AbortSignal, MutationObserver, ResizeObserver, IntersectionObserver, PerformanceObserver, HTMLAnchorElement, HTMLLinkElement, HTMLScriptElement, HTMLImageElement, HTMLFormElement, HTMLInputElement, HTMLTextAreaElement, HTMLButtonElement, HTMLSelectElement, HTMLOptionElement, HTMLTemplateElement, HTMLCanvasElement, HTMLIFrameElement });
Object.assign(Node, { ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8, DOCUMENT_NODE: 9, DOCUMENT_FRAGMENT_NODE: 11 });

// Einstiegspunkte für den Host
const KIND = { click: PointerEvent, dblclick: MouseEvent, mousedown: MouseEvent, mouseup: MouseEvent, mousemove: MouseEvent, mouseover: MouseEvent, mouseout: MouseEvent, contextmenu: MouseEvent, pointerdown: PointerEvent, pointerup: PointerEvent, wheel: WheelEvent, keydown: KeyboardEvent, keyup: KeyboardEvent, keypress: KeyboardEvent, input: InputEvent, focus: FocusEvent, blur: FocusEvent };
def(G, {
  __dispatch(node, type, init) { const t = node ? wrap(node) : G; const e = new (KIND[type] || Event)(type, init); e.isTrusted = true; return t.dispatchEvent(e); },
  __repl(code) { const v = (0, eval)(code); G.$_ = v; return show(v, typeof v === 'string' ? 1 : 0); },
  // Elemente mit id sind als globale Namen erreichbar (Altlast, aber verbreitet).
  __names(ids) { for (const k of ids) if (!(k in G)) Object.defineProperty(G, k, { configurable: true, get: () => document.getElementById(k) ?? undefined, set: v => Object.defineProperty(G, k, { value: v, writable: true, enumerable: true, configurable: true }) }); },
  __select(node) { G.$0 = wrap(node); },
});
})()`;
