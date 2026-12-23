// Box-Erzeugung: DOM + Styles -> Box-Baum.

import { flatChildren } from './dom.js';

const REPLACED = new Set(['img', 'svg', 'input', 'textarea', 'select', 'video', 'canvas', 'iframe']);

export class Box {
  constructor(node, style, inner) {
    this.node = node;     // DOM-Knoten (null bei anonymen Boxen)
    this.style = style;
    this.inner = inner;   // 'flow' | 'flex' | 'grid' | 'table' | 'replaced' | 'inline' | 'text' | 'br'
    this.children = [];
    this.parent = null;
    this.out = null;      // 'float' | 'abs'
    this.atom = false;    // inline-block & Co.
    this.item = false;    // Flex-/Grid-Item oder Tabellenzelle
    this.x = this.y = this.w = this.h = 0;
    this.m = this.p = this.b = [0, 0, 0, 0];
    this.lines = null;
    this.placed = [];
  }

  add(list) { for (const b of list) { b.parent = this; this.children.push(b); } return this; }
  get isInline() { return !this.out && (this.atom || this.inner === 'inline' || this.inner === 'text' || this.inner === 'br'); }
}

export function buildTree(doc, styles) {
  const root = doc.root;
  if (!root) return null;
  const cx = { styles, map: new Map() };
  const [box] = build(root, cx);
  if (box) { box.root = true; box.map = cx.map; }
  return box || null;
}

const INNER = { flex: 'flex', 'inline-flex': 'flex', grid: 'grid', 'inline-grid': 'grid', table: 'table', 'inline-table': 'table' };

function anonStyle(parent, display) {
  const s = Object.create(Object.getPrototypeOf(parent));
  for (const k of ['color', 'font-size', 'font-weight', 'font-style', 'font-family', 'line-height', 'text-align', 'text-transform', 'text-indent', 'letter-spacing', 'white-space', 'list-style-type', 'list-style-position', 'visibility', 'cursor', 'word-break', 'overflow-wrap', 'border-collapse', 'border-spacing', 'pointer-events', 'direction', 'fam']) s[k] = parent[k];
  s.display = display;
  return s;
}

function textBox(node, text, style) {
  const b = new Box(node, style, 'text');
  b.text = text;
  return b;
}

function pseudoBox(el, style) {
  const parts = [];
  for (const m of style.content.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|attr\(\s*([\w-]+)\s*\)|(open|close)-quote/g)) {
    parts.push(m[3] ? el.get(m[3]) ?? '' : m[4] ? (m[4] === 'open' ? '„' : '“')
      : (m[1] ?? m[2]).replace(/\\([0-9a-f]{1,6})\s?|\\([^])/gi, (_, h, c) => h ? String.fromCodePoint(parseInt(h, 16)) : c === '\n' ? '' : c));
  }
  const d = style.display;
  if (d === 'none') return [];
  const text = parts.join('');
  const b = new Box(el, style, d === 'inline' ? 'inline' : INNER[d] || 'flow');
  b.pseudo = true;
  if (text) b.add([textBox(null, text, style)]);
  return [flags(b, style)];
}

function flags(b, s) {
  if (s.position === 'absolute' || s.position === 'fixed') b.out = 'abs';
  else if (s.float !== 'none') b.out = 'float';
  else if (/^inline-/.test(s.display)) b.atom = true;
  return b;
}

function build(node, cx) {
  const out = create(node, cx);
  if (out.length === 1 && out[0].node === node) cx.map.set(node, out[0]);
  return out;
}

function create(node, cx) {
  if (node.type !== 'element') return [];
  const s = cx.styles.styles.get(node);
  if (!s || s.display === 'none') return [];

  if (REPLACED.has(node.tag) && !(node.tag === 'input' && node.get('type') === 'hidden')) {
    const b = flags(new Box(node, s, 'replaced'), s);
    if (s.display === 'inline') b.atom = !b.out;
    return [b];
  }
  if (node.tag === 'br') return [new Box(node, s, 'br')];

  const kids = [];
  const before = cx.styles.before(node), after = cx.styles.after(node);
  if (before) kids.push(...pseudoBox(node, before));
  for (const c of flatChildren(node)) {
    if (c.type === 'text') { if (c.data) kids.push(textBox(c, c.data, s)); } else kids.push(...build(c, cx));
  }
  if (after) kids.push(...pseudoBox(node, after));
  if (s.display === 'contents') return kids;

  if (s.display === 'inline') {
    const hasBlock = kids.some(k => !k.out && !k.isInline);
    const b = flags(new Box(node, s, hasBlock ? 'flow' : 'inline'), s);
    b.split = hasBlock;
    return [hasBlock ? wrapInline(b, kids) : b.add(kids)];
  }

  const b = flags(new Box(node, s, INNER[s.display] || 'flow'), s);
  if (s.display === 'list-item' && s['list-style-type'] !== 'none') b.marker = marker(node, s['list-style-type']);

  if (b.inner === 'flex' || b.inner === 'grid') {
    let run = [];
    const flush = () => {
      if (run.some(r => r.inner !== 'text' || /[^ \t\n\r\f]/.test(r.text))) {
        const a = new Box(null, anonStyle(s, 'block'), 'flow');
        a.item = true;
        b.add([a.add(run)]);
      }
      run = [];
    };
    for (const k of kids) {
      if (k.inner === 'text' || k.inner === 'br') { run.push(k); continue; }
      flush();
      if (!k.out) { k.item = true; k.atom = false; }
      b.add([k]);
    }
    flush();
    return [b];
  }
  if (b.inner === 'table') { b.add(kids.filter(k => !(k.inner === 'text' && !k.text.trim()))); return [b]; }
  if (s.display === 'table-cell') b.item = true;
  return [wrapInline(b, kids)];
}

/** Gemischte Kinder: Inline-Folgen in anonyme Blöcke packen. */
function wrapInline(b, kids) {
  if (!kids.some(k => !k.out && !k.isInline)) return b.add(kids);
  let run = [];
  const flush = () => {
    if (run.some(r => !r.out && (r.inner !== 'text' || /[^ \t\n\r\f]/.test(r.text)))) {
      b.add([new Box(null, anonStyle(b.style, 'block'), 'flow').add(run)]);
    } else b.add(run.filter(r => r.out));
    run = [];
  };
  for (const k of kids) {
    if (k.isInline || (k.out && run.length)) run.push(k);
    else { flush(); b.add([k]); }
  }
  flush();
  return b;
}

const ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];

function marker(li, type) {
  if (type === 'disc') return '•';
  if (type === 'circle') return '◦';
  if (type === 'square') return '▪';
  if (/^["']/.test(type)) return type.slice(1, -1);
  const list = li.parent;
  let n = parseInt(list?.get?.('start') ?? '1');
  if (Number.isNaN(n)) n = 1;
  for (const c of list.children) {
    if (c.tag !== 'li') continue;
    if (c.has('value') && !Number.isNaN(parseInt(c.get('value')))) n = parseInt(c.get('value'));
    if (c === li) break;
    n++;
  }
  if (/alpha|latin/.test(type) && n > 0) {
    let s = '';
    for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + (k - 1) % 26) + s;
    return (type.startsWith('upper') ? s.toUpperCase() : s) + '.';
  }
  if (/roman/.test(type) && n > 0 && n < 4000) {
    let s = '', k = n;
    for (const [v, r] of ROMAN) while (k >= v) { s += r; k -= v; }
    return (type.startsWith('upper') ? s.toUpperCase() : s) + '.';
  }
  return (type === 'decimal-leading-zero' && n < 10 ? '0' : '') + n + '.';
}
