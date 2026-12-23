// Style-Stufe: Kaskade, Vererbung, berechnete Werte.
import { parseCSS, parseDeclarations, matchMedia } from './css/parser.js';
import { matches } from './css/selectors.js';
import { parseLength, computeLength, parseColor, expandDeclaration, GLOBAL, FONT_SIZES, TRANSPARENT } from './css/values.js';
import { flatChildren, rootOf, slotOf } from './dom.js';
import UA from './css/ua.js';

const INHERITED = {
  color: 'rgb(0, 0, 0)', 'font-size': 16, 'font-weight': 400, 'font-style': 'normal', 'font-family': 'serif', 'line-height': 'normal',
  'text-align': 'start', 'text-transform': 'none', 'text-indent': 0, 'letter-spacing': 0, 'white-space': 'normal', 'list-style-type': 'disc', 'list-style-position': 'outside',
  visibility: 'visible', cursor: 'auto', 'word-break': 'normal', 'overflow-wrap': 'normal', 'border-collapse': 'separate', 'border-spacing': 0, 'pointer-events': 'auto', direction: 'ltr', fill: '', stroke: '', '-webkit-text-fill-color': 'currentcolor',
};
const RESET = {
  display: 'inline', position: 'static', float: 'none', clear: 'none', width: 'auto', height: 'auto', 'min-width': 'auto', 'min-height': 'auto', 'max-width': 'none', 'max-height': 'none',
  top: 'auto', right: 'auto', bottom: 'auto', left: 'auto', 'z-index': 'auto', opacity: 1, 'overflow-x': 'visible', 'overflow-y': 'visible', 'box-sizing': 'content-box', 'vertical-align': 'baseline',
  'background-color': TRANSPARENT, 'background-image': 'none', 'background-repeat': 'repeat', 'background-position': '0% 0%', 'background-size': 'auto', 'background-clip': 'border-box', clip: 'auto', 'clip-path': 'none', 'mask-image': 'none', 'mask-size': 'auto', 'mask-position': '0% 0%', 'mask-repeat': 'repeat', 'box-shadow': 'none', transform: 'none',
  'text-decoration-line': 'none', 'text-decoration-color': 'currentcolor', 'object-fit': 'fill', 'aspect-ratio': 'auto', content: 'normal',
  'outline-width': 0, 'outline-style': 'none', 'outline-color': 'currentcolor', 'text-overflow': 'clip',
  'flex-direction': 'row', 'flex-wrap': 'nowrap', 'flex-grow': 0, 'flex-shrink': 1, 'flex-basis': 'auto', order: 0, 'justify-content': 'normal', 'align-items': 'normal', 'align-self': 'auto', 'align-content': 'normal', 'justify-items': 'normal', 'justify-self': 'auto', 'row-gap': 0, 'column-gap': 0,
  'grid-template-columns': 'none', 'grid-template-rows': 'none', 'grid-template-areas': 'none', 'grid-auto-rows': 'auto', 'grid-auto-columns': 'auto', 'grid-auto-flow': 'row', 'grid-column-start': 'auto', 'grid-column-end': 'auto', 'grid-row-start': 'auto', 'grid-row-end': 'auto',
};
const LENGTHS = new Set(['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height', 'top', 'right', 'bottom', 'left', 'flex-basis', 'row-gap', 'column-gap', 'text-indent', 'letter-spacing', 'border-spacing', 'outline-width', 'vertical-align']);
const NUMBERS = new Set(['opacity', 'flex-grow', 'flex-shrink', 'order']);
const COLORS = new Set(['color', '-webkit-text-fill-color', 'background-color', 'outline-color', 'text-decoration-color']);
for (const s of ['top', 'right', 'bottom', 'left']) {
  RESET['margin-' + s] = RESET['padding-' + s] = RESET[`border-${s}-width`] = 0;
  RESET[`border-${s}-style`] = 'none';
  RESET[`border-${s}-color`] = 'currentcolor';
  for (const p of ['margin-' + s, 'padding-' + s, `border-${s}-width`]) LENGTHS.add(p);
  COLORS.add(`border-${s}-color`);
}
for (const c of ['top-left', 'top-right', 'bottom-right', 'bottom-left']) { RESET[`border-${c}-radius`] = 0; LENGTHS.add(`border-${c}-radius`); }

const INH_KEYS = Object.keys(INHERITED);
const BASE = { ...RESET, ...INHERITED };
export const PROPERTY_NAMES = Object.keys(BASE).sort();

let uaSheet;

const BLOCKIFY = { inline: 'block', 'inline-block': 'block', 'inline-flex': 'flex', 'inline-grid': 'grid', 'inline-table': 'table', contents: 'contents' };

/** Regeln eines Baums (Dokument oder Shadow-Root), nach dem letzten Selektorteil sortiert. */
class Scope {
  constructor(sheets, env) {
    this.byId = new Map(); this.byClass = new Map(); this.byTag = new Map();
    this.any = []; this.host = []; this.slotted = []; this.parts = [];
    this.keyframes = new Map();
    this.dynamic = this.wide = this.wideState = false;
    this.count = 0;
    let order = 0;
    for (const sheet of sheets) {
      if (sheet.media && !matchMedia(sheet.media, env)) continue;
      for (const [k, v] of sheet.keyframes) this.keyframes.set(k, v);
      for (const rule of sheet.rules) {
        if (rule.media.length && !rule.media.every(m => matchMedia(m, env))) continue;
        this.count++;
        for (const sel of rule.selectors) {
          if (sel.dynamic) this.dynamic = true;
          if (sel.wide) this.wide = true;
          if (sel.wideState) this.wideState = true;
          const k = sel.parts.at(-1);
          const entry = { sel, rule, order: order++, ua: sheet.origin === 'ua' };
          if (sel.pseudo === 'slotted') { this.slotted.push(entry); continue; }
          if (sel.pseudo === 'part') { this.parts.push(entry); continue; }
          if (k.host) { this.host.push(entry); continue; }
          const [map, key] = k.id ? [this.byId, k.id] : k.classes.length ? [this.byClass, k.classes[0]] : k.tag ? [this.byTag, k.tag] : [null];
          if (!map) this.any.push(entry);
          else if (map.has(key)) map.get(key).push(entry);
          else map.set(key, [entry]);
        }
      }
    }
  }
}
const ranked = l => l.sort((a, b) => a.sel.weight - b.sel.weight || a.order - b.order);
let uaScope, sheetNo = 0;

export class StyleEngine {
  /** env: { width, height, dark }, state: { hover, active, focus } */
  constructor(sheets, env, state = {}, fonts = new Map(), sheetsOf = () => []) {
    this.sheets = sheets;
    this.fonts = fonts; // Familienname (klein) -> geladener Alias
    this.sheetsOf = sheetsOf; // Stylesheets eines Shadow-Roots
    uaSheet ??= parseCSS(UA, { origin: 'ua' });
    uaScope ??= new Scope([uaSheet], env);
    this.env = env;
    this.state = state;
    this.styles = new Map();
    this.pseudos = { before: new Map(), after: new Map() };
    this.main = new Scope(sheets, env);
    this.keyframes = this.main.keyframes;
    this.scopes = new Map(); // gleiche Stylesheets in vielen Komponenten: nur einmal aufbereiten
    this.dynamic = this.main.dynamic; // gibt es :hover/:active-Regeln?
    this.wide = this.main.wide; // :has() – DOM-Änderungen wirken auch nach oben
    this.wideState = this.main.wideState; // :has(:hover) – auch Zustände wirken nach oben
    this.ruleCount = this.main.count + uaScope.count;
  }

  /** Regeln und Selektor-Kontext des Baums, in dem ein Element steht. */
  scopeOf(root) {
    if (!root.host) return { rules: this.main, ctx: this.state };
    if (root._styled?.engine === this && root._styled.run === this.runs) return root._styled;
    const sheets = this.sheetsOf(root), key = sheets.map(s => s._no ??= ++sheetNo).join();
    let rules = this.scopes.get(key);
    if (!rules) {
      this.scopes.set(key, rules = new Scope(sheets, this.env));
      this.dynamic ||= rules.dynamic; this.wide ||= rules.wide; this.wideState ||= rules.wideState;
      this.ruleCount += rules.count;
    }
    const ctx = Object.create(this.state);
    ctx.host = root.host;
    return root._styled = { engine: this, run: this.runs, rules, ctx };
  }

  /** dirty: Menge geänderter Elemente. Alles außerhalb ihrer Teilbäume wird übernommen. */
  run(doc, dirty = null) {
    this.runs = (this.runs || 0) + 1;
    this.old = dirty && this.styles.size ? { styles: this.styles, before: this.pseudos.before, after: this.pseudos.after } : null;
    this.dirty = dirty;
    this.styles = new Map();
    this.pseudos = { before: new Map(), after: new Map() };
    this.computed = 0;
    const root = doc.root;
    this.rem = 16;
    if (!root) return this.styles;
    this.visit(root, { ...BASE, vars: null, fam: BASE['font-family'] }, !this.old);
    this.old = this.dirty = null;
    return this.styles;
  }

  visit(el, parentStyle, force) {
    const prev = this.old?.styles.get(el);
    if (!force && prev && !this.dirty.has(el)) {
      this.styles.set(el, prev);
      for (const p of ['before', 'after']) { const s = this.old[p].get(el); if (s) this.pseudos[p].set(el, s); }
      if (prev.display !== 'none') for (const c of flatChildren(el)) if (c.type === 'element') this.visit(c, prev, false);
      return;
    }
    this.computed++;
    const cs = this.compute(el, parentStyle, null);
    if (el.parent?.type === 'document') this.rem = cs['font-size'];
    this.styles.set(el, cs);
    if (cs.display === 'none') return;
    for (const p of ['before', 'after']) {
      const ps = this.compute(el, cs, p);
      if (ps) this.pseudos[p].set(el, ps);
    }
    for (const c of flatChildren(el)) if (c.type === 'element') this.visit(c, cs, true);
  }

  before(el) { return this.pseudos.before.get(el); }
  after(el) { return this.pseudos.after.get(el); }

  /** Passende Regeln, aufsteigend nach Kaskadenpriorität. */
  match(el, pseudo = null) {
    const collect = (scope, ctx) => {
      const out = [];
      const test = list => {
        if (list) for (const r of list) if (r.sel.pseudo === pseudo && matches(el, r.sel, ctx)) out.push(r);
      };
      if (scope.any.length) test(scope.any);
      test(scope.byTag.get(el.tag));
      if (el.id) test(scope.byId.get(el.id));
      for (const c of el.classes) test(scope.byClass.get(c));
      return ranked(out);
    };
    const ua = collect(uaScope, this.state), root = rootOf(el), own = this.scopeOf(root), out = ua;
    // Regeln aus dem Inneren einer Komponente (:host, ::slotted) weichen denen von außen.
    if (el.shadow) {
      const s = this.scopeOf(el.shadow);
      out.push(...ranked(s.rules.host.filter(r => r.sel.pseudo === pseudo && matches(el, r.sel, s.ctx))));
    }
    if (el.parent?.shadow && !pseudo) {
      const s = this.scopeOf(el.parent.shadow);
      if (s.rules.slotted.length) {
        const slot = slotOf(el);
        if (slot) out.push(...ranked(s.rules.slotted.filter(r => r.sel.arg.some(a => matches(el, a, this.state)) && matches(slot, r.sel, s.ctx))));
      }
    }
    out.push(...collect(own.rules, own.ctx));
    if (root.host && !pseudo && el.has('part')) {
      const o = this.scopeOf(rootOf(root.host)), names = el.get('part').split(/\s+/);
      out.push(...ranked(o.rules.parts.filter(r => r.sel.part.every(p => names.includes(p)) && matches(root.host, r.sel, o.ctx))));
    }
    return out;
  }

  compute(el, parent, pseudo) {
    const matched = this.match(el, pseudo);
    if (pseudo && !matched.length) return null;

    const decls = [], important = [];
    const add = list => { for (const d of list) (d.important ? important : decls).push(d); };
    let i = 0;
    for (; i < matched.length && matched[i].ua; i++) add(matched[i].rule.decls);
    if (!pseudo) decls.push(...hints(el));
    for (; i < matched.length; i++) add(matched[i].rule.decls);
    if (!pseudo && el.attrs.has('style')) add(inlineStyle(el));
    decls.push(...important);

    let vars = parent.vars;
    for (const d of decls) {
      if (d.name[0] === '-' && d.name[1] === '-') {
        if (vars === parent.vars) vars = Object.create(parent.vars);
        vars[d.name] = d.value;
      }
    }
    const spec = Object.create(null);
    for (const d of decls) {
      if (d.name[0] === '-' && d.name[1] === '-') continue;
      if (/\bvar\(/.test(d.value)) {
        const v = substitute(d.value, vars, 0);
        if (v !== null) for (const [n, x] of expandDeclaration(d.name, v)) spec[n] = x;
      } else spec[d.name] = d.value;
    }
    if (pseudo && (!spec.content || spec.content === 'none' || spec.content === 'normal')) return null;

    const anim = spec.animation ?? (spec['animation-name'] && `${spec['animation-name']} ${spec['animation-fill-mode'] || ''}`);
    const frames = pseudo ? this.keyframes : this.scopeOf(rootOf(el)).rules.keyframes;
    if (anim && (frames.size || this.keyframes.size)) {
      const w = anim.split(/[\s,]+/);
      if (w.includes('forwards') || w.includes('both')) for (const n of w) for (const d of frames.get(n) || this.keyframes.get(n) || []) spec[d.name] = d.value;
    }

    const cs = Object.create(BASE);
    cs.vars = vars;
    for (const k of INH_KEYS) cs[k] = parent[k];
    cs.fam = parent.fam;
    if (pseudo) cs['text-decoration-line'] = 'none';

    const ctx = { em: parent['font-size'], rem: this.rem, vw: this.env.width, vh: this.env.height };
    if (spec['font-size'] !== undefined) cs['font-size'] = fontSize(spec['font-size'], parent['font-size'], ctx);
    ctx.em = cs['font-size'];
    // Ausrichtung durch <center>/align gilt für die Tabelle selbst, nicht für ihren Inhalt.
    if (el.tag === 'table' && !pseudo && cs['text-align'].startsWith('-webkit-')) cs['text-align'] = 'start';
    if (spec.color !== undefined) this.assign(cs, 'color', spec.color, parent, ctx);
    for (const k in spec) if (k !== 'font-size' && k !== 'color' && k in BASE) this.assign(cs, k, spec[k], parent, ctx);

    if (spec['font-family'] !== undefined) cs.fam = this.fonts.size ? cs['font-family'].split(',').map(f => { const a = this.fonts.get(f.trim().replace(/["']/g, '').toLowerCase()); return a ? `"${a}"` : f; }).join(',') : cs['font-family'];
    for (const s of ['top', 'right', 'bottom', 'left']) {
      const st = cs[`border-${s}-style`];
      if (st === 'none' || st === 'hidden') cs[`border-${s}-width`] = 0;
    }
    const d = cs.display;
    if (d === '-webkit-box' || d === '-webkit-flex') cs.display = d === '-webkit-box' ? 'block' : 'flex';
    // display: contents erzeugt keine Box, maßgeblich ist dann die nächste darüber.
    const pd = parent.display === 'contents' ? parent.pd : parent.display;
    cs.pd = pd;
    if (cs.position === 'absolute' || cs.position === 'fixed' || /flex|grid/.test(pd)) cs.float = 'none';
    if (cs.float !== 'none' || cs.position === 'absolute' || cs.position === 'fixed' || pd === 'flex' || pd === 'inline-flex' || pd === 'grid' || pd === 'inline-grid' || el.parent?.type === 'document' && !pseudo) {
      cs.display = BLOCKIFY[cs.display] || cs.display;
    }
    return cs;
  }

  assign(cs, k, v, parent, ctx) {
    if (GLOBAL.has(v)) {
      const inh = v === 'inherit' || (v !== 'initial' && k in INHERITED);
      cs[k] = inh ? parent[k] : BASE[k];
      return;
    }
    if (COLORS.has(k)) {
      let c = parseColor(v);
      if (c === null) return;
      if (c === 'currentcolor') c = k === 'color' ? parent.color : c;
      cs[k] = c;
      return;
    }
    if (k === 'font-weight') {
      const p = parent[k];
      cs[k] = v === 'bold' ? 700 : v === 'normal' ? 400 : v === 'bolder' ? (p < 400 ? 400 : p < 600 ? 700 : 900) : v === 'lighter' ? (p < 600 ? 100 : p < 800 ? 400 : 700) : parseInt(v) || p;
      return;
    }
    if (k === 'line-height') {
      if (v === 'normal') { cs[k] = v; return; }
      const ast = parseLength(v);
      if (!ast) return;
      if (ast.u === '') cs[k] = { num: ast.n };
      else { const l = computeLength(ast, ctx); cs[k] = typeof l === 'number' ? l : { num: (l?.pct ?? 120) / 100 }; if (cs[k].num !== undefined && ast.u === '%') cs[k] = cs[k].num * ctx.em; }
      return;
    }
    if (NUMBERS.has(k)) {
      const l = parseLength(v);
      if (l && l.n !== undefined) cs[k] = l.u === '%' ? l.n / 100 : l.n;
      return;
    }
    if (LENGTHS.has(k)) {
      if (v === 'normal') { cs[k] = 0; return; }
      const ast = parseLength(k === 'border-spacing' ? v.split(' ')[0] : v);
      if (ast) { const l = computeLength(ast, ctx); if (l !== null) cs[k] = l; } else cs[k] = v;
      return;
    }
    if (k === 'z-index') { cs[k] = v === 'auto' ? v : parseInt(v); return; }
    if (/^grid-template|^grid-auto|^(background|mask)-(size|position)|^box-shadow|^transform/.test(k)) {
      // Relative Einheiten hier schon in px umrechnen, Prozent und fr bleiben.
      cs[k] = v.replace(/(-?[\d.]+)(r?em|vw|vh|ch|pt)\b/g, (_, n, u) => computeLength({ n: +n, u }, ctx) + 'px');
      return;
    }
    cs[k] = k === 'font-family' || k === 'content' || k === 'background-image' || k === 'mask-image' ? v : v.toLowerCase();
  }
}

function fontSize(v, parent, ctx) {
  if (GLOBAL.has(v)) return v === 'initial' ? 16 : parent;
  if (FONT_SIZES[v]) return FONT_SIZES[v];
  if (v === 'smaller') return parent / 1.2;
  if (v === 'larger') return parent * 1.2;
  const l = computeLength(parseLength(v), ctx);
  if (typeof l === 'number') return Math.max(0, l);
  return l && l.px !== undefined ? Math.max(0, l.px + l.pct * parent / 100) : parent;
}

function substitute(v, vars, depth) {
  if (depth > 12) return null;
  for (let guard = 0; guard < 50; guard++) {
    const at = v.search(/\bvar\(/);
    if (at < 0) return v.trim();
    let d = 0, e = at + 3;
    for (; e < v.length; e++) { if (v[e] === '(') d++; else if (v[e] === ')' && --d === 0) break; }
    const inner = v.slice(at + 4, e);
    const c = inner.indexOf(',');
    const name = (c < 0 ? inner : inner.slice(0, c)).trim();
    let r = vars?.[name];
    if (r !== undefined) r = substitute(r, vars, depth + 1);
    if (r === undefined || r === null) { if (c < 0) return null; r = inner.slice(c + 1).trim(); }
    v = v.slice(0, at) + r + v.slice(e + 1);
    if (v.length > 1e5) return null;
  }
  return null;
}

export function inlineStyle(el) {
  const text = el.attrs.get('style') || '';
  if (el._styleText !== text) { el._styleText = text; el._styleDecls = parseDeclarations(text); }
  return el._styleDecls;
}

const dim = v => /^\s*[\d.]+\s*%/.test(v) ? parseFloat(v) + '%' : /^\s*[\d.]+/.test(v) ? parseFloat(v) + 'px' : null;
const legacyColor = v => parseColor(v) ? v : /^[0-9a-f]{3,6}$/i.test(v) ? '#' + v : null;

/** Darstellungsattribute alter HTML-Seiten (width, bgcolor, align …). */
function hints(el) {
  const out = [];
  if (!el.attrs.size) {
    if (el.tag !== 'td' && el.tag !== 'th') return out;
  }
  const a = el.attrs, t = el.tag;
  const put = (name, value) => { if (value !== null && value !== undefined) for (const [n, v] of expandDeclaration(name, value)) out.push({ name: n, value: v }); };
  const table = t === 'table' || t === 'td' || t === 'th' || t === 'tr';
  if (table || t === 'img' || t === 'svg' || t === 'hr' || t === 'col' || t === 'video' || t === 'iframe') {
    if (a.has('width')) put('width', dim(a.get('width')));
    if (a.has('height')) put('height', dim(a.get('height')));
  }
  if (a.has('bgcolor')) put('background-color', legacyColor(a.get('bgcolor')));
  if (t === 'body' && a.has('text')) put('color', legacyColor(a.get('text')));
  if (t === 'font') {
    if (a.has('color')) put('color', legacyColor(a.get('color')));
    if (a.has('face')) put('font-family', a.get('face'));
    if (a.has('size')) {
      const s = a.get('size'), n = /^[+-]/.test(s) ? 3 + parseInt(s) : parseInt(s);
      put('font-size', [10, 13, 16, 18, 24, 32, 48][Math.max(1, Math.min(7, n || 3)) - 1] + 'px');
    }
  }
  if (a.has('align')) {
    const v = a.get('align').toLowerCase();
    if (t === 'table') { if (v === 'center') put('margin', '0 auto'); else if (v === 'left' || v === 'right') put('float', v); }
    else if (t === 'img') { if (v === 'left' || v === 'right') put('float', v); else put('vertical-align', v); }
    else if (/^(left|right|center|justify)$/.test(v)) put('text-align', v === 'center' || v === 'right' ? '-webkit-' + v : v);
  }
  if (a.has('valign')) put('vertical-align', a.get('valign').toLowerCase());
  if (a.has('nowrap')) put('white-space', 'nowrap');
  if (t === 'ol' && a.has('type')) put('list-style-type', { a: 'lower-alpha', A: 'upper-alpha', i: 'lower-roman', I: 'upper-roman' }[a.get('type')] ?? 'decimal');
  if (t === 'img' && a.has('border')) put('border', `${parseInt(a.get('border')) || 0}px solid`);
  if (t === 'table') {
    if (a.has('cellspacing')) put('border-spacing', dim(a.get('cellspacing')));
    const b = a.has('border') ? parseInt(a.get('border') || '1') : 0;
    if (b) put('border', `${b}px outset #808080`);
  } else if (t === 'td' || t === 'th') {
    const tb = el.parent?.closest?.(x => x.tag === 'table');
    if (tb?.has('cellpadding')) put('padding', dim(tb.get('cellpadding')));
    if (tb?.has('border') && tb.get('border') !== '0') put('border', '1px inset #808080');
  }
  return out;
}

const GENERIC = { 'system-ui': '"Segoe UI", system-ui', '-apple-system': '"Segoe UI"', blinkmacsystemfont: '"Segoe UI"', monospace: 'Consolas, monospace', serif: '"Times New Roman", serif', 'sans-serif': 'Arial, sans-serif' };
const famCache = new Map();

/** Canvas-Font-String. */
export function fontOf(cs) {
  if (Object.hasOwn(cs, '_font')) return cs._font;
  const list = cs.fam ?? cs['font-family'];
  let fam = famCache.get(list);
  if (!fam) {
    fam = list.split(',').map(f => { f = f.trim(); return GENERIC[f.toLowerCase()] || f; }).join(', ');
    famCache.set(list, fam);
  }
  return cs._font = `${cs['font-style'] === 'normal' ? '' : 'italic '}${cs['font-weight']} ${Math.round(cs['font-size'] * 100) / 100}px ${fam}`;
}

export const colorOf = (cs, k) => cs[k] === 'currentcolor' ? cs.color : cs[k];

/** Berechneter Wert als CSS-Text (getComputedStyle, DevTools). */
export function serialize(v) {
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  if (v && typeof v === 'object') {
    if (v.num !== undefined) return String(v.num);
    if (v.fn) return `${v.fn}(…)`;
    return v.px ? `calc(${v.pct}% + ${v.px}px)` : `${v.pct}%`;
  }
  return String(v);
}
const UNITLESS = new Set(['opacity', 'flex-grow', 'flex-shrink', 'order', 'z-index', 'font-weight']);
export function computedText(cs, k) {
  const v = cs[k];
  if (v === undefined) return cs.vars?.[k] ?? '';
  if (COLORS.has(k)) return colorOf(cs, k);
  return typeof v === 'number' && !UNITLESS.has(k) ? serialize(v) + 'px' : serialize(v);
}
