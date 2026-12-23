// DOM: Knotenbaum ohne Abhängigkeit zu einer Host-DOM.

export const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'noscript', 'iframe', 'xmp', 'noembed', 'noframes']);

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\u00a0/g, '&nbsp;');
const escAttr = s => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/** Oberster Knoten: Dokument, Shadow-Root oder loser Teilbaum. */
export const rootOf = n => { while (n.parent) n = n.parent; return n; };
/** Elternknoten über die Grenze eines Shadow-Baums hinweg. */
export const up = n => n.parent?.host || n.parent;
export function connected(n) {
  for (;;) { n = rootOf(n); if (n.type === 'document') return true; if (!n.host) return false; n = n.host; }
}

/** Knoten, die an dieser Stelle eines Shadow-Baums eingesetzt werden. */
export function assigned(slot) {
  const root = rootOf(slot), host = root.host;
  if (!host) return [];
  const name = slot.get('name') || '';
  for (const e of root.elements()) if (e.tag === 'slot' && (e.get('name') || '') === name) { if (e !== slot) return []; break; }
  return host.children.filter(c => c.type === 'element' ? (c.get('slot') || '') === name : c.type === 'text' && !name);
}
export const slotOf = n => {
  const root = n.parent?.shadow;
  if (!root || (n.type !== 'element' && n.type !== 'text')) return null;
  const name = (n.type === 'element' && n.get('slot')) || '';
  for (const e of root.elements()) if (e.tag === 'slot' && (e.get('name') || '') === name) return e;
  return null;
};

/** Kinder, wie sie dargestellt werden: Shadow-Baum statt Kinder, eingesetzte Knoten statt <slot>. */
export function flatChildren(n) {
  if (n.shadow) return n.shadow.children;
  if (n.tag === 'slot') { const a = assigned(n); if (a.length) return a; }
  return n.children;
}

const adopt = (n, doc) => { n.doc = doc; for (const c of n.children) adopt(c, doc); if (n.content) adopt(n.content, doc); if (n.shadow) adopt(n.shadow, doc); };

export class Node {
  constructor(type, doc) {
    this.type = type; // 'element' | 'text' | 'comment' | 'doctype' | 'document' | 'fragment'
    this.doc = doc;
    this.parent = null;
    this.children = [];
  }

  /** kind 'self': nur dieses Element und seine Nachfahren können betroffen sein. */
  changed(kind) {
    const d = this.doc;
    if (!d) return;
    if (kind !== 'self') d._ids = null;
    d.onMutate?.(this, kind);
  }

  get index() { return this.parent ? this.parent.children.indexOf(this) : -1; }

  remove() {
    if (!this.parent) return;
    const p = this.parent;
    p.children.splice(this.index, 1);
    this.parent = null;
    p.changed();
  }

  append(node) { return this.insertBefore(node, null); }

  insertBefore(node, ref) {
    if (node.contains(this)) throw new Error('HierarchyRequestError: Knoten kann nicht in sich selbst eingefügt werden');
    if (ref && ref.parent !== this) throw new Error('NotFoundError: Referenzknoten ist kein Kind dieses Knotens');
    if (node === ref) return node;
    if (node.type === 'fragment') {
      for (const c of [...node.children]) this.insertBefore(c, ref);
      return node;
    }
    node.remove();
    if (node.doc !== this.doc) adopt(node, this.doc);
    const at = ref ? this.children.indexOf(ref) : this.children.length;
    this.children.splice(at, 0, node);
    node.parent = this;
    this.changed();
    return node;
  }

  contains(other) {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }

  *walk() {
    for (const c of this.children) { yield c; yield* c.walk(); }
  }

  *elements() {
    for (const n of this.walk()) if (n.type === 'element') yield n;
  }

  get text() {
    if (this.type === 'text' || this.type === 'comment') return this.data;
    let s = '';
    for (const n of this.walk()) if (n.type === 'text') s += n.data;
    return s;
  }

  set text(v) {
    if (this.type === 'text' || this.type === 'comment') { this.data = String(v); this.changed('self'); return; }
    for (const c of this.children) c.parent = null;
    this.children = [];
    if (v !== '') this.append(new Text(String(v), this.doc));
    this.changed();
  }

  get innerHTML() { return (this.content || this).children.map(c => c.outerHTML).join(''); }

  get outerHTML() {
    if (this.type === 'text') return RAW.has(this.parent?.tag) ? this.data : esc(this.data);
    if (this.type === 'comment') return `<!--${this.data}-->`;
    if (this.type === 'doctype') return `<!DOCTYPE ${this.data}>`;
    if (this.type !== 'element') return this.innerHTML;
    let s = '<' + this.tag;
    for (const [k, v] of this.attrs) s += v === '' ? ` ${k}` : ` ${k}="${escAttr(v)}"`;
    return VOID.has(this.tag) ? s + '>' : `${s}>${this.innerHTML}</${this.tag}>`;
  }

  clone(deep) {
    let n;
    if (this.type === 'element') {
      n = new Element(this.tag, this.doc);
      n.attrs = new Map(this.attrs);
    } else if (this.type === 'text') n = new Text(this.data, this.doc);
    else { n = new Node(this.type, this.doc); n.data = this.data; }
    if (deep && this.content) for (const c of this.content.children) { const k = c.clone(true); k.parent = n.content; n.content.children.push(k); }
    if (deep) for (const c of this.children) { const k = c.clone(true); k.parent = n; n.children.push(k); }
    return n;
  }
}

export class Text extends Node {
  constructor(data, doc) { super('text', doc); this.data = data; }
}

export class Comment extends Node {
  constructor(data, doc) { super('comment', doc); this.data = data; }
}

export class Element extends Node {
  constructor(tag, doc) {
    super('element', doc);
    this.tag = tag;
    this.attrs = new Map();
    this._classes = null;
    if (tag === 'template') this.content = new Node('fragment', doc);
  }

  attachShadow(mode) {
    if (this.shadow) throw new Error('NotSupportedError: Element hat schon einen Shadow-Baum');
    this.shadow = new Node('fragment', this.doc);
    this.shadow.host = this;
    this.shadow.mode = mode;
    this.changed();
    return this.shadow;
  }

  get(name) { return this.attrs.get(name) ?? null; }
  has(name) { return this.attrs.has(name); }

  set(name, value) {
    this.attrs.set(name, String(value));
    if (name === 'class') this._classes = null;
    this.changed(name === 'style' ? 'self' : undefined);
  }

  unset(name) {
    if (!this.attrs.delete(name)) return;
    if (name === 'class') this._classes = null;
    this.changed(name === 'style' ? 'self' : undefined);
  }

  get id() { return this.attrs.get('id') || ''; }

  get classes() {
    return this._classes ??= new Set((this.attrs.get('class') || '').split(/\s+/).filter(Boolean));
  }

  get elementChildren() { return this.children.filter(c => c.type === 'element'); }

  closest(fn) {
    for (let n = this; n?.type === 'element'; n = n.parent) if (fn(n)) return n;
    return null;
  }

  /** Wie closest, aber auch aus einem Shadow-Baum hinaus. */
  closestUp(fn) {
    for (let n = this; n?.type === 'element'; n = up(n)) if (fn(n)) return n;
    return null;
  }

  // Formularwert: "dirty value" hat Vorrang vor dem Attribut.
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.tag === 'textarea') return this.text;
    if (this.tag === 'select') {
      const o = this.selectedOption;
      return o ? o.get('value') ?? o.text.trim() : '';
    }
    return this.get('value') ?? (this.get('type') === 'checkbox' || this.get('type') === 'radio' ? 'on' : '');
  }

  set value(v) {
    v = String(v);
    if (this.tag === 'select') {
      this._selected = this.options.find(o => (o.get('value') ?? o.text.trim()) === v) || null;
    } else {
      this._value = v;
      this.caret = v.length;
    }
    this.changed();
  }

  get options() { return [...this.elements()].filter(e => e.tag === 'option'); }

  get selectedOption() {
    const os = this.options;
    return (os.includes(this._selected) && this._selected) || os.find(o => o.has('selected')) || os[0] || null;
  }

  get checked() { return this._checked ?? this.has('checked'); }

  set checked(v) {
    if (v && this.get('type') === 'radio' && this.get('name')) {
      const scope = this.closest(n => n.tag === 'form') || this.doc;
      for (const e of scope.elements()) {
        if (e !== this && e.tag === 'input' && e.get('type') === 'radio' && e.get('name') === this.get('name') && e.checked) { e._checked = false; e.changed(); }
      }
    }
    this._checked = !!v;
    this.changed();
  }
}

export class Document extends Node {
  constructor(url = 'about:blank') {
    super('document', null);
    this.doc = this;
    this.url = url;
    this.onMutate = null;
  }

  get root() { return this.children.find(c => c.type === 'element') || null; }
  get head() { return this.root?.children.find(c => c.tag === 'head') || null; }
  get body() { return this.root?.children.find(c => c.tag === 'body') || null; }

  get title() {
    for (const e of this.elements()) if (e.tag === 'title') return e.text.replace(/\s+/g, ' ').trim();
    return '';
  }

  byId(id) {
    if (!this._ids) {
      this._ids = new Map();
      for (const e of this.elements()) { const i = e.attrs.get('id'); if (i && !this._ids.has(i)) this._ids.set(i, e); }
    }
    return this._ids.get(id) || null;
  }
}
