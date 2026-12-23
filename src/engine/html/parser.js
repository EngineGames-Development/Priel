// Tree Builder: Token -> DOM. Vereinfachte Fassung des Spec-Algorithmus mit
// impliziten html/head/body, automatischem Schließen und Formatierungs-Rekonstruktion.
import { Document, Element, Text, Comment, Node, VOID } from '../dom.js';
import { tokenize } from './tokenizer.js';

const HEAD_TAGS = new Set(['title', 'meta', 'link', 'style', 'script', 'base', 'noscript', 'template']);
const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'details', 'dialog', 'dir', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'ul', 'li', 'dt', 'dd', 'listing', 'plaintext', 'xmp']);
const FORMATTING = new Set(['a', 'b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u']);
const SCOPE = new Set(['html', 'body', 'table', 'td', 'th', 'caption', 'template', 'button', 'object', 'svg']);
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

// Beim Öffnen von <key> wird ein offenes Element aus `close` geschlossen,
// gesucht wird nach oben bis zu einem Element aus `stop`.
const IMPLIED = {
  li: { close: ['li'], stop: ['ul', 'ol', 'menu', 'table', 'td', 'th', 'body'] },
  dt: { close: ['dt', 'dd'], stop: ['dl', 'table', 'td', 'th', 'body'] },
  dd: { close: ['dt', 'dd'], stop: ['dl', 'table', 'td', 'th', 'body'] },
  option: { close: ['option'], stop: ['select', 'optgroup', 'datalist', 'body'] },
  optgroup: { close: ['option', 'optgroup'], stop: ['select', 'body'] },
  tr: { close: ['tr', 'caption', 'colgroup'], stop: ['table', 'body'] },
  td: { close: ['td', 'th'], stop: ['tr', 'table', 'body'] },
  th: { close: ['td', 'th'], stop: ['tr', 'table', 'body'] },
  tbody: { close: ['thead', 'tbody', 'tfoot', 'caption', 'colgroup'], stop: ['table', 'body'] },
  thead: { close: ['thead', 'tbody', 'tfoot', 'caption', 'colgroup'], stop: ['table', 'body'] },
  tfoot: { close: ['thead', 'tbody', 'tfoot', 'caption', 'colgroup'], stop: ['table', 'body'] },
};

class TreeBuilder {
  constructor(doc, root) {
    this.doc = doc;
    this.stack = [root];
    this.formatting = []; // aktive Formatierungselemente
    this.fragment = root !== doc;
  }

  get top() { return this.stack[this.stack.length - 1]; }

  attach(node, parent = this.top) {
    parent = parent.content || parent;
    node.parent = parent;
    parent.children.push(node);
    return node;
  }

  open(tag, attrs) {
    const el = new Element(tag, this.doc);
    if (attrs) el.attrs = attrs;
    this.attach(el);
    this.stack.push(el);
    return el;
  }

  hasOpen(tag) { return this.stack.some(e => e.tag === tag); }

  popUntil(el) {
    while (this.stack.length > 1) {
      const e = this.stack.pop();
      if (e._savedFormatting) { this.formatting = e._savedFormatting; delete e._savedFormatting; }
      if (e === el) return;
    }
  }

  closeImplied(close, stop) {
    for (let i = this.stack.length - 1; i > 0; i--) {
      const e = this.stack[i];
      if (close.includes(e.tag)) return this.popUntil(e);
      if (stop.includes(e.tag)) return;
    }
  }

  closeP() {
    for (let i = this.stack.length - 1; i > 0; i--) {
      if (this.stack[i].tag === 'p') return this.popUntil(this.stack[i]);
      if (SCOPE.has(this.stack[i].tag)) return;
    }
  }

  ensureBody() {
    if (this.fragment) return;
    if (!this.hasOpen('html')) this.open('html');
    if (this.hasOpen('body')) return;
    if (!this.doc.head) { this.open('head'); }
    if (this.hasOpen('head')) this.popUntil(this.stack.find(e => e.tag === 'head'));
    this.open('body');
  }

  // <b><p>x</b>y</p>: nach dem Schließen eines Blocks offene Formate neu aufbauen.
  reconstruct() {
    for (let i = 0; i < this.formatting.length; i++) {
      const f = this.formatting[i];
      if (this.stack.includes(f)) continue;
      this.formatting[i] = this.open(f.tag, new Map(f.attrs));
    }
  }

  text(data) {
    if (!data) return;
    const blank = !/[^ \t\n\f]/.test(data);
    const t = this.top.tag;
    if (!this.fragment && !this.hasOpen('template')) {
      if (t === 'title' || t === 'style' || t === 'script' || t === 'noscript') { this.attach(new Text(data, this.doc)); return; }
      if (!this.hasOpen('body')) {
        if (blank) return;
        this.ensureBody();
      }
    }
    const cur = this.top;
    if (blank && ['table', 'tbody', 'thead', 'tfoot', 'tr', 'colgroup'].includes(cur.tag)) return;
    if (!blank) this.reconstruct();
    const last = (this.top.content || this.top).children.at(-1);
    if (last?.type === 'text') last.data += data;
    else this.attach(new Text(data, this.doc));
  }

  start({ tag, attrs, selfClosing }) {
    if (!this.fragment && !this.hasOpen('template')) {
      if (tag === 'html' || tag === 'body') {
        if (tag === 'html' && !this.hasOpen('html')) { this.open('html', attrs); return; }
        if (tag === 'body') this.ensureBody();
        const el = this.stack.find(e => e.tag === tag);
        for (const [k, v] of attrs) if (!el.attrs.has(k)) el.attrs.set(k, v);
        el._classes = null;
        return;
      }
      if (tag === 'head') {
        if (!this.hasOpen('html')) this.open('html');
        if (!this.doc.head) this.open('head', attrs);
        return;
      }
      if (!this.hasOpen('body')) {
        if (HEAD_TAGS.has(tag)) {
          if (!this.hasOpen('html')) this.open('html');
          if (!this.doc.head) this.open('head');
          else if (!this.hasOpen('head')) this.stack.push(this.doc.head);
        } else this.ensureBody();
      }
    }

    if (this.hasOpen('svg') || this.hasOpen('math')) {
      const el = this.open(tag, attrs);
      if (selfClosing) this.popUntil(el);
      return;
    }

    if (CLOSES_P.has(tag)) this.closeP();
    if (HEADINGS.has(tag) && HEADINGS.has(this.top.tag)) this.stack.pop();
    const imp = IMPLIED[tag];
    if (imp) this.closeImplied(imp.close, imp.stop);
    if (tag === 'a') {
      const open = this.formatting.find(f => f.tag === 'a');
      if (open) this.end('a');
    }
    if (tag === 'button' && this.hasOpen('button')) this.end('button');
    // Fehlende Tabellen-Zwischenebenen ergänzen.
    if (tag === 'tr' && this.top.tag === 'table') this.open('tbody');
    if ((tag === 'td' || tag === 'th') && this.top.tag !== 'tr') {
      if (this.top.tag === 'table') this.open('tbody');
      if (['tbody', 'thead', 'tfoot'].includes(this.top.tag)) this.open('tr');
    }

    if (!HEAD_TAGS.has(tag) && !imp && !CLOSES_P.has(tag)) this.reconstruct();
    if (tag === 'image') tag = 'img';
    const el = this.open(tag, attrs);
    if (VOID.has(tag)) { this.stack.pop(); return; }
    if (selfClosing && tag === 'svg') { this.stack.pop(); return; }
    if (FORMATTING.has(tag)) this.formatting.push(el);
    // Neue Zelle: Formatierung von außen wirkt über Vererbung, nicht über Rekonstruktion.
    if (tag === 'td' || tag === 'th' || tag === 'caption') { el._savedFormatting = this.formatting; this.formatting = []; }
  }

  end(tag) {
    if (tag === 'body' || tag === 'html') return; // Nachfolgender Inhalt landet weiter im body.
    if (tag === 'br') { this.start({ tag: 'br', attrs: new Map() }); return; }
    if (tag === 'p' && !this.hasOpen('p')) { this.ensureBody(); this.open('p'); this.stack.pop(); return; }

    let i = this.stack.length - 1;
    const barrier = FORMATTING.has(tag) || !['table', 'td', 'th', 'tr', 'tbody', 'thead', 'tfoot', 'template'].includes(tag);
    for (; i > 0; i--) {
      const t = this.stack[i].tag;
      if (t === tag || (HEADINGS.has(tag) && HEADINGS.has(t))) break;
      if (barrier && ['td', 'th', 'table', 'body', 'html'].includes(t)) { i = 0; break; }
    }
    if (FORMATTING.has(tag)) {
      const k = this.formatting.findLastIndex(f => f.tag === tag);
      if (k >= 0) this.formatting.splice(k, 1);
    }
    if (i <= 0) return;
    const el = this.stack[i];
    this.popUntil(el);
    // Deklarativer Shadow-Baum: <template shadowrootmode="open">
    const mode = tag === 'template' && !this.fragment && el.get('shadowrootmode');
    if (mode && el.parent?.type === 'element' && !el.parent.shadow) {
      const host = el.parent;
      host.children.splice(host.children.indexOf(el), 1);
      el.parent = null;
      const s = host.attachShadow(mode);
      s.children = el.content.children;
      s.declared = true;
      for (const c of s.children) c.parent = s;
    }
  }

  run(html, opts) {
    for (const t of tokenize(html, opts)) {
      if (t.type === 'text') this.text(t.data);
      else if (t.type === 'start') this.start(t);
      else if (t.type === 'end') this.end(t.tag);
      else if (t.type === 'comment') this.attach(new Comment(t.data, this.doc));
      else if (t.type === 'doctype' && !this.fragment && !this.doc.children.length) {
        const d = new Node('doctype', this.doc);
        d.data = t.data;
        this.attach(d);
      }
    }
  }
}

export function parseHTML(html, url, opts) {
  const doc = new Document(url);
  const b = new TreeBuilder(doc, doc);
  b.run(html, opts);
  b.ensureBody();
  return doc;
}

/** Für innerHTML: liefert die geparsten Knoten ohne Elternknoten. */
export function parseFragment(html, doc) {
  const root = new Node('fragment', doc);
  new TreeBuilder(doc, root).run(html);
  return root;
}
