// Entwicklerwerkzeuge der eigenen Engine: Elemente, Konsole, Netzwerk, Pipeline.
import { el, icon } from './lib.js';
import { PROPERTY_NAMES, computedText } from '../engine/style.js';

const TABS = [['elements', 'Elemente'], ['console', 'Konsole'], ['network', 'Netzwerk'], ['pipeline', 'Pipeline']];
const ms = v => v === undefined || v === null ? '–' : (v < 10 ? v.toFixed(2) : Math.round(v)).toString().replace('.', ',') + ' ms';
const kb = n => n < 1024 ? n + ' B' : (n / 1024).toFixed(1).replace('.', ',') + ' KB';
const r1 = v => Math.round(v * 10) / 10;

export class DevTools {
  constructor(root, { redraw, layout, button }) {
    Object.assign(this, { root, redraw, layout, button, tab: 'elements', page: null, sel: null, over: null, picking: false, expanded: new WeakSet(), history: [], hi: 0 });
    this.body = el('div.body');
    this.tabs = TABS.map(([id, name]) => el('button', { role: 'tab', onclick: () => { this.tab = id; this.render(); } }, name));
    this.picker = el('button.tool', { title: 'Element auf der Seite auswählen', onclick: () => { this.picking = !this.picking; this.render(); } }, icon('pick'));
    const drag = el('div.drag', { onpointerdown: e => {
      drag.setPointerCapture(e.pointerId);
      const y = e.clientY, h = root.offsetHeight;
      drag.onpointermove = m => { root.style.height = Math.max(120, Math.min(innerHeight - 220, h + y - m.clientY)) + 'px'; };
      drag.onpointerup = () => { drag.onpointermove = null; };
    } });
    root.append(drag, el('div.head', {}, this.picker, this.tabs, el('span.sp'), el('button.tool', { title: 'Schließen (F12)', onclick: () => this.open(false) }, icon('x'))), this.body);
  }

  open(on = this.root.hidden) {
    this.root.hidden = !on;
    this.visible = on;
    this.button.classList.toggle('on', on);
    if (!on) { this.stopPick(); this.over = null; }
    this.layout();
    if (on) this.render();
    this.redraw();
  }

  attach(page) {
    if (this.page === page) return;
    this.page = page;
    this.sel = this.over = null;
    this.root.hidden = !this.visible || !page;
    this.button.classList.toggle('on', !this.root.hidden);
    if (!this.root.hidden) this.render();
  }

  update(what) {
    if (this.root.hidden) return;
    const mine = { elements: ['frame'], console: ['console'], network: ['network'], pipeline: ['frame', 'scroll', 'load'] }[this.tab];
    if (!mine.includes(what) || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.root.hidden || this.root.querySelector('textarea:focus')) return;
      this.render(true);
    }, 120);
  }

  stopPick() { if (!this.picking) return; this.picking = false; this.over = null; this.render(); this.redraw(); }
  hover(n) { if (n !== this.over) { this.over = n; this.redraw(); } }

  pick(n) {
    this.picking = false; this.over = null;
    if (!n) { this.render(); return; }
    this.tab = 'elements';
    this.select(n);
    this.body.querySelector('.nrow.on')?.scrollIntoView({ block: 'center' });
  }

  select(n) {
    this.sel = n;
    for (let p = n.parent; p; p = p.parent) this.expanded.add(p);
    if (n.type === 'element' && this.page?.js) this.page.js.call('__select', this.page.ref(n));
    this.render(true);
    this.redraw();
  }

  render(keep = false) {
    this.tabs.forEach((b, i) => b.setAttribute('aria-selected', String(TABS[i][0] === this.tab)));
    this.picker.classList.toggle('on', this.picking);
    if (!this.page?.doc) { this.body.replaceChildren(el('div.none', {}, 'Die Seite wird geladen.')); return; }
    const pos = keep ? [...this.body.querySelectorAll('.scroll')].map(s => [s.scrollTop, s.scrollLeft]) : [];
    this[this.tab]();
    [...this.body.querySelectorAll('.scroll')].forEach((s, i) => { if (pos[i]) [s.scrollTop, s.scrollLeft] = pos[i]; });
  }

  // ---------- Elemente ----------
  elements() {
    const doc = this.page.doc;
    if (this.sel && !doc.contains(this.sel)) this.sel = null;
    if (!this.expanded.has(doc)) { this.expanded.add(doc); if (doc.root) this.expanded.add(doc.root); if (doc.body) this.expanded.add(doc.body); }
    this.sel ??= doc.body;
    const rows = [];
    const cut = (s, n) => s.length > n ? s.slice(0, n) + '…' : s;
    const add = (n, depth, ...kids) => {
      const row = el('div.nrow' + (n === this.sel ? '.on' : ''), {
        onmousedown: e => { if (e.target.className === 'tw' && e.target.textContent) this.toggle(n); else this.select(n); },
        ondblclick: () => this.toggle(n),
        onmouseenter: () => this.hover(n.type === 'element' ? n : n.parent), onmouseleave: () => this.hover(null),
      }, ...kids);
      row.style.paddingLeft = 6 + depth * 14 + 'px';
      rows.push(row);
    };
    const walk = (n, d) => {
      if (rows.length > 4000) return;
      if (n.type === 'text') { const t = n.data.replace(/\s+/g, ' ').trim(); if (t) add(n, d, el('span.tw'), el('span.tx', {}, cut(t, 200))); return; }
      if (n.type === 'comment') { add(n, d, el('span.tw'), el('span.cm', {}, `<!--${cut(n.data.trim(), 120)}-->`)); return; }
      if (n.type !== 'element') { if (n.type === 'doctype') add(n, d, el('span.tw'), el('span.cm', {}, `<!DOCTYPE ${n.data}>`)); return; }
      const kids = n.children.filter(c => c.type !== 'text' || c.data.trim());
      const attrs = [...n.attrs].flatMap(([k, v]) => [' ', el('span.an', {}, k), v ? '="' : '', v ? el('span.av', {}, cut(v, 120)) : '', v ? '"' : '']);
      const tag = s => el('span.tg', {}, s);
      const single = kids.length === 1 && kids[0].type === 'text' && kids[0].data.trim().length < 80;
      const open = this.expanded.has(n) && !single && kids.length;
      const head = [el('span.tw', {}, kids.length && !single ? (open ? '▾' : '▸') : ''), tag('<' + n.tag), ...attrs, tag('>')];
      if (open) { add(n, d, ...head); kids.forEach(c => walk(c, d + 1)); add(n, d, el('span.tw'), tag(`</${n.tag}>`)); if (rows.at(-1).classList.contains('on')) rows.at(-1).classList.remove('on'); } else add(n, d, ...head, single ? el('span.tx', {}, kids[0].data.trim()) : kids.length ? '…' : '', kids.length ? tag(`</${n.tag}>`) : '');
    };
    doc.children.forEach(c => walk(c, 0));
    this.body.replaceChildren(el('div.tree.scroll', {}, rows), this.info());
  }

  toggle(n) { this.expanded.has(n) ? this.expanded.delete(n) : this.expanded.add(n); this.render(true); }

  info() {
    const n = this.sel?.type === 'element' ? this.sel : this.sel?.parent, box = el('div.info.scroll');
    if (n?.type !== 'element') return box;
    const cs = this.page.engine?.styles.get(n), r = this.page.rect(n);
    box.append(el('h3', {}, 'element.style'), el('textarea', { spellcheck: 'false', 'aria-label': 'Inline-Stil', placeholder: 'z. B. color: teal; padding: 8px', value: n.get('style') || '', oninput: e => { e.target.value.trim() ? n.set('style', e.target.value) : n.unset('style'); } }));
    // <textarea value> muss als Property gesetzt werden
    box.querySelector('textarea').value = n.get('style') || '';
    if (r) {
      const { m, b, p, inner } = r.box, side = v => [r1(v[0]), el('i', {}, String(r1(v[3]))), el('i', {}, String(r1(v[1])))];
      const cw = r.w - b[1] - b[3] - p[1] - p[3], ch = r.h - b[0] - b[2] - p[0] - p[2];
      box.append(el('h3', {}, `Boxmodell (${{ flow: 'Blockfluss', flex: 'Flexbox', grid: 'Grid', table: 'Tabelle', inline: 'Inline', replaced: 'Ersetzt' }[inner] || inner})`),
        el('div.boxm', {}, el('div.m', { title: 'margin' }, side(m), el('div.b', { title: 'border' }, side(b), el('div.p', { title: 'padding' }, side(p), el('div.c', {}, `${r1(Math.max(0, cw))} × ${r1(Math.max(0, ch))}`), r1(p[2])), r1(b[2])), r1(m[2]))));
    }
    const seen = new Set();
    box.append(el('h3', {}, 'Regeln'), el('div.rules', {}, this.page.rulesFor(n).map(q => el('div.rule', {}, el('span.src', {}, q.source), el('div.sel', {}, q.selector + ' {'),
      q.decls.map(d => { const off = seen.has(d.name) && !d.important; seen.add(d.name); return el('div.d' + (off ? '.off' : ''), {}, el('b', {}, d.name), ': ' + d.value + (d.important ? ' !important' : '') + ';'); }), '}'))));
    if (cs) box.append(el('h3', {}, 'Berechnet'), el('div.comp', {}, PROPERTY_NAMES.filter(k => Object.hasOwn(cs, k) && computedText(cs, k) !== '').flatMap(k => [el('span', {}, k), el('span', {}, computedText(cs, k))])));
    return box;
  }

  // ---------- Konsole ----------
  console() {
    const old = this.body.querySelector('.con input'), typed = old?.value || '', focus = old && document.activeElement === old;
    const out = el('div.out.scroll', {}, this.page.console.map(c => el('div.log.' + c.level, {}, c.text)));
    if (!this.page.console.length) out.append(el('div.none', {}, 'Keine Meldungen. Unten kannst du JavaScript im Kontext der Seite ausführen; $0 ist das ausgewählte Element.'));
    const input = el('input', { 'aria-label': 'JavaScript', spellcheck: 'false', autocomplete: 'off', onkeydown: e => {
      const d = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (!d) return;
      this.hi = Math.max(0, Math.min(this.history.length, this.hi + d));
      input.value = this.history[this.hi] || '';
      e.preventDefault();
    } });
    input.value = typed;
    this.body.replaceChildren(el('div.con', {}, out, el('form', { onsubmit: e => {
      e.preventDefault();
      const c = input.value.trim();
      if (!c) return;
      input.value = '';
      this.history.push(c); this.hi = this.history.length;
      this.page.repl(c);
      this.render();
      this.body.querySelector('.con input').focus();
    } }, '›', input)));
    if (focus) input.focus();
    requestAnimationFrame(() => { out.scrollTop = out.scrollHeight; });
  }

  // ---------- Netzwerk ----------
  network() {
    const names = { document: 'Dokument', stylesheet: 'Stylesheet', script: 'Skript', image: 'Bild', fetch: 'fetch', font: 'Schrift' };
    const rq = this.page.requests;
    this.body.replaceChildren(el('div.scroll', { style: 'flex:1' }, el('table', {},
      el('tr', {}, el('th', {}, `Adresse (${rq.length})`), el('th', {}, 'Status'), el('th', {}, 'Art'), el('th', {}, 'Typ'), el('th.num', {}, 'Größe'), el('th.num', {}, 'Dauer')),
      rq.map(q => el('tr' + (q.error || q.status >= 400 ? '.bad' : ''), {}, el('td.u', { title: q.url.slice(0, 2000) }, q.url.slice(0, 500)), el('td', {}, q.error || (q.time === null ? 'lädt' : String(q.status))), el('td', {}, names[q.kind]), el('td', {}, q.type), el('td.num', {}, kb(q.size)), el('td.num', {}, ms(q.time)))))));
  }

  // ---------- Pipeline ----------
  pipeline() {
    const m = this.page.metrics;
    const once = [['network', 'Dokument laden', ''], ['parse', 'HTML-Parser', 'Token → DOM'], ['css', 'CSS-Parser', 'externe Stylesheets'], ['script', 'JavaScript', 'QuickJS']];
    const each = [['style', 'Style', 'Kaskade'], ['boxes', 'Boxen', 'Box-Baum'], ['layout', 'Layout', 'Geometrie'], ['paint', 'Paint', 'Display List'], ['raster', 'Raster', 'Canvas']];
    const max = Math.max(...[...once, ...each].map(s => m[s[0]] || 0), 1);
    const row = kind => ([k, name, sub]) => { const b = el('div.bar'); b.style.width = (m[k] || 0) / max * 100 + '%'; return el('div.stage' + kind, {}, el('span', {}, name, sub ? el('small', {}, sub) : null), b, el('span.num', {}, ms(m[k]))); };
    const fact = (n, v) => el('span', {}, el('b', {}, typeof v === 'number' ? v.toLocaleString('de-DE') : v ?? '–'), ' ' + n);
    this.body.replaceChildren(el('div.pipe.scroll', {}, once.map(row('.once')), each.map(row('')), el('div.facts', {}, fact('Elemente', m.nodes), fact('davon neu berechnet', m.computed), fact('CSS-Regeln', m.rules), fact('Zeichenbefehle', m.ops), fact('davon im Bild', m.drawn), fact('Durchläufe', m.updates), fact('bis load', ms(m.load)))));
  }

  // ---------- Hervorhebung auf der Seite ----------
  overlay(g, page, scale) {
    const n = this.over || (this.visible && this.tab === 'elements' && this.sel?.type === 'element' && this.sel !== page.doc.body ? this.sel : null);
    if (this.root.hidden || !n) return;
    const r = page.rect(n);
    if (!r) return;
    const { m, b, p } = r.box;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    const x = r.x - page.scroll.x, y = r.y - page.scroll.y;
    const ring = (o, i, c) => { g.fillStyle = c; g.beginPath(); g.rect(o[0], o[1], o[2], o[3]); g.rect(i[0], i[1], i[2], i[3]); g.fill('evenodd'); };
    const inset = (q, e) => [q[0] + e[3], q[1] + e[0], Math.max(0, q[2] - e[1] - e[3]), Math.max(0, q[3] - e[0] - e[2])];
    const B = [x, y, r.w, r.h], M = [x - m[3], y - m[0], r.w + m[1] + m[3], r.h + m[0] + m[2]], P = inset(B, b), C = inset(P, p);
    if (this.over) { ring(M, B, 'rgba(227,140,60,.45)'); ring(B, P, 'rgba(230,200,90,.55)'); ring(P, C, 'rgba(120,190,100,.45)'); g.fillStyle = 'rgba(90,120,255,.35)'; g.fillRect(...C); } else { g.strokeStyle = '#4f22ff'; g.lineWidth = 1.5; g.strokeRect(...B); }
    if (!this.over) return;
    const label = `${n.tag}${n.id ? '#' + n.id : ''}${[...n.classes].slice(0, 2).map(c => '.' + c).join('')}  ${r1(r.w)} × ${r1(r.h)}`;
    g.font = '12px "Segoe UI"';
    const w = g.measureText(label).width + 14, ly = y > 26 ? y - 24 : Math.min(y + r.h + 4, page.viewport.height - 24);
    g.fillStyle = '#1b1d2b'; g.beginPath(); g.roundRect(Math.max(2, x), Math.max(2, ly), w, 21, 4); g.fill();
    g.fillStyle = '#f1f2fa'; g.fillText(label, Math.max(2, x) + 7, Math.max(2, ly) + 15);
  }
}
