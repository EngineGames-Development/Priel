// Selektoren: Text -> Struktur, Spezifität, Matching (von rechts nach links).

const IDENT = /(?:\\[^\n]|[\w\u0080-\uffff-])+/y;
const unesc = s => s.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_, h, c) => h ? String.fromCodePoint(parseInt(h, 16)) : c);

export function splitTop(s, sep) {
  const out = [];
  let depth = 0, start = 0, q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    else if (!depth && c === sep) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out;
}

const cache = new Map();

/** Ungültige Selektoren werden einzeln verworfen. */
export function parseSelectorList(text) {
  let r = cache.get(text);
  if (!r) {
    r = splitTop(text, ',').map(t => { try { return parseSelector(t.trim()); } catch { return null; } }).filter(Boolean);
    if (cache.size > 5000) cache.clear();
    cache.set(text, r);
  }
  return r;
}

function parseSelector(s) {
  if (!s) throw 0;
  const sel = { text: s, parts: [], spec: [0, 0, 0], pseudo: null };
  let i = 0, comb = null;
  let cur = null;
  const ident = () => {
    IDENT.lastIndex = i;
    const m = IDENT.exec(s);
    if (!m) throw 0;
    i = IDENT.lastIndex;
    return unesc(m[0]);
  };
  const compound = () => cur ??= (sel.parts.push({ comb, tag: null, id: null, classes: [], tests: [] }), comb = null, sel.parts.at(-1));

  while (i < s.length) {
    const c = s[i];
    if (/[\s>+~]/.test(c)) {
      const m = /^\s*([>+~]?)\s*/.exec(s.slice(i));
      i += m[0].length;
      if (i >= s.length) { if (m[1]) throw 0; break; }
      cur = null;
      comb = m[1] || ' ';
      continue;
    }
    if (sel.pseudo) throw 0;
    const k = compound();
    if (c === '*') { i++; }
    else if (c === '#') { i++; k.id = ident(); sel.spec[0]++; }
    else if (c === '.') { i++; k.classes.push(ident()); sel.spec[1]++; }
    else if (c === '[') {
      const e = s.indexOf(']', i);
      const m = /^\[\s*([\w:-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))\s*([is])?\s*)?\]$/i.exec(s.slice(i, e + 1));
      if (!m) throw 0;
      k.tests.push(attrTest(m[1].toLowerCase(), m[2], m[3] ?? m[4] ?? m[5], m[6]));
      sel.spec[1]++;
      i = e + 1;
    } else if (c === ':') {
      const dbl = s[i + 1] === ':';
      i += dbl ? 2 : 1;
      const name = ident().toLowerCase();
      let arg = null;
      if (s[i] === '(') {
        let d = 0, j = i;
        for (; j < s.length; j++) { if (s[j] === '(') d++; else if (s[j] === ')' && --d === 0) break; }
        arg = s.slice(i + 1, j).trim();
        i = j + 1;
      }
      if (dbl || name === 'before' || name === 'after') {
        if (name === 'slotted' && arg) { sel.arg = parseSelectorList(arg); if (!sel.arg.length) throw 0; if (sel.arg.some(l => l.dynamic)) sel.dynamic = true; } else if (name === 'part' && arg) sel.part = arg.split(/\s+/);
        else if (name !== 'before' && name !== 'after') throw 0;
        sel.pseudo = name;
        sel.spec[2]++;
      } else if (name === 'host' || name === 'host-context') {
        k.host = true;
        sel.spec[1]++;
        const list = arg && parseSelectorList(arg);
        if (list) {
          if (!list.length) throw 0;
          if (list.some(l => l.dynamic)) sel.dynamic = true;
          k.tests.push(name === 'host' ? (e, ctx) => list.some(l => matches(e, l, { ...ctx, hover: ctx.hover, active: ctx.active, focus: ctx.focus, host: null })) : e => !!e.closestUp(x => list.some(l => matches(x, l, null))));
        }
      } else k.tests.push(pseudoClass(name, arg, sel));
    } else { k.tag = ident().toLowerCase(); sel.spec[2]++; }
  }
  if (!sel.parts.length || comb) throw 0;
  sel.weight = sel.spec[0] * 1e6 + sel.spec[1] * 1e3 + sel.spec[2];
  return sel;
}

function attrTest(name, op, val, flag) {
  if (!op) return e => e.attrs.has(name);
  const ci = flag?.toLowerCase() === 'i' || name === 'type';
  if (ci) val = val.toLowerCase();
  return e => {
    let a = e.attrs.get(name);
    if (a === undefined) return false;
    if (ci) a = a.toLowerCase();
    switch (op) {
      case '=': return a === val;
      case '~=': return !!val && a.split(/\s+/).includes(val);
      case '|=': return a === val || a.startsWith(val + '-');
      case '^=': return !!val && a.startsWith(val);
      case '$=': return !!val && a.endsWith(val);
      case '*=': return !!val && a.includes(val);
    }
  };
}

function nth(arg) {
  const s = arg.toLowerCase().replace(/\s+/g, '');
  if (s === 'odd') return [2, 1];
  if (s === 'even') return [2, 0];
  const m = /^([+-]?\d*)n([+-]\d+)?$/.exec(s);
  if (m) return [m[1] === '' || m[1] === '+' ? 1 : m[1] === '-' ? -1 : +m[1], +(m[2] || 0)];
  if (/^[+-]?\d+$/.test(s)) return [0, +s];
  throw 0;
}

const nthTest = (arg, fromEnd, ofType) => {
  const [a, b] = nth(arg);
  return e => {
    if (!e.parent) return false;
    let list = e.parent.children, n = 1;
    const at = list.indexOf(e), step = fromEnd ? 1 : -1;
    for (let i = at + step; i >= 0 && i < list.length; i += step) {
      if (list[i].type === 'element' && (!ofType || list[i].tag === e.tag)) n++;
    }
    return a === 0 ? n === b : (n - b) / a >= 0 && (n - b) % a === 0;
  };
};

const FORM = new Set(['input', 'button', 'select', 'textarea', 'option', 'fieldset']);

function pseudoClass(name, arg, sel) {
  if (name !== 'where' && name !== 'is' && name !== 'not' && name !== 'has') sel.spec[1]++;
  const addMax = list => {
    const m = list.reduce((a, b) => !a || b.weight > a.weight ? b : a, null);
    if (m) for (let i = 0; i < 3; i++) sel.spec[i] += m.spec[i];
  };
  switch (name) {
    case 'root': return e => e.parent?.type === 'document';
    case 'scope': return (e, ctx) => ctx?.scope ? e === ctx.scope : e.parent?.type === 'document';
    case 'first-child': return nthTest('1', false, false);
    case 'last-child': return nthTest('1', true, false);
    case 'first-of-type': return nthTest('1', false, true);
    case 'last-of-type': return nthTest('1', true, true);
    case 'only-child': return e => e.parent?.children.filter(c => c.type === 'element').length === 1;
    case 'only-of-type': return e => e.parent?.children.filter(c => c.tag === e.tag).length === 1;
    case 'nth-child': return nthTest(arg, false, false);
    case 'nth-last-child': return nthTest(arg, true, false);
    case 'nth-of-type': return nthTest(arg, false, true);
    case 'nth-last-of-type': return nthTest(arg, true, true);
    case 'empty': return e => !e.children.some(c => c.type === 'element' || (c.type === 'text' && c.data));
    case 'link': case 'any-link': return e => (e.tag === 'a' || e.tag === 'area') && e.has('href');
    case 'visited': return () => false; // bewusst nie: verhindert History-Sniffing
    case 'hover': sel.dynamic = true; return (e, ctx) => !!ctx?.hover?.has(e);
    case 'active': sel.dynamic = true; return (e, ctx) => !!ctx?.active?.has(e);
    case 'focus': case 'focus-visible': return (e, ctx) => ctx?.focus === e;
    case 'focus-within': return (e, ctx) => !!ctx?.focus && e.contains(ctx.focus);
    case 'checked': return e => e.tag === 'option' ? e.closest(x => x.tag === 'select')?.selectedOption === e : e.tag === 'input' && e.checked;
    case 'disabled': return e => FORM.has(e.tag) && e.has('disabled');
    case 'enabled': return e => FORM.has(e.tag) && !e.has('disabled');
    case 'required': return e => FORM.has(e.tag) && e.has('required');
    case 'placeholder-shown': return e => e.has('placeholder') && !e.value;
    case 'target': return e => { const h = e.doc.url.split('#')[1]; return !!h && e.id === h; };
    case 'lang': return e => !!e.closest(x => { const l = x.get('lang'); return l === arg || l?.startsWith(arg + '-'); });
    case 'defined': return e => !e.tag.includes('-') || !!e._defined;
    case 'not': case 'is': case 'where': case 'matches': {
      const list = parseSelectorList(arg);
      if (name === 'not' && !list.length) throw 0;
      if (name !== 'where') addMax(list);
      if (list.some(l => l.dynamic)) sel.dynamic = true;
      if (list.some(l => l.wide)) sel.wide = true;
      if (list.some(l => l.wideState)) sel.wideState = true;
      return name === 'not'
        ? (e, ctx) => !list.some(l => matches(e, l, ctx))
        : (e, ctx) => list.some(l => matches(e, l, ctx));
    }
    case 'has': {
      sel.wide = true; // hängt von Nachfahren ab: keine Teilberechnung möglich
      const list = splitTop(arg, ',').map(t => {
        const m = /^\s*([>+~]?)\s*([^]+)$/.exec(t);
        return { comb: m[1], sel: parseSelector(m[2].trim()) };
      });
      addMax(list.map(l => l.sel));
      if (list.some(l => l.sel.dynamic)) sel.dynamic = sel.wideState = true;
      return (e, ctx) => list.some(({ comb, sel: q }) => {
        if (comb === '>') return e.elementChildren.some(c => matches(c, q, ctx));
        if (comb) {
          const sib = e.parent.elementChildren;
          const at = sib.indexOf(e);
          return sib.slice(at + 1, comb === '+' ? at + 2 : undefined).some(c => matches(c, q, ctx));
        }
        for (const c of e.elements()) if (matches(c, q, ctx)) return true;
        return false;
      });
    }
    default: throw 0;
  }
}

/** Elternelement; innerhalb eines Shadow-Baums ist der Host für :host erreichbar. */
const parentOf = (e, ctx) => { const p = e.parent; return p?.type === 'element' ? p : p?.host && ctx?.host === p.host ? p.host : null; };

function matchCompound(e, p, ctx) {
  if (!!p.host !== (!!ctx?.host && ctx.host === e)) return false;
  if (p.tag && p.tag !== e.tag) return false;
  if (p.id && p.id !== e.attrs.get('id')) return false;
  for (const c of p.classes) if (!e.classes.has(c)) return false;
  for (const t of p.tests) if (!t(e, ctx)) return false;
  return true;
}

function prevElement(e) {
  const l = e.parent?.children;
  if (!l) return null;
  for (let i = l.indexOf(e) - 1; i >= 0; i--) if (l[i].type === 'element') return l[i];
  return null;
}

export function matches(e, sel, ctx, i = sel.parts.length - 1) {
  const p = sel.parts[i];
  if (!matchCompound(e, p, ctx)) return false;
  if (i === 0) return true;
  switch (p.comb) {
    case ' ':
      for (let a = parentOf(e, ctx); a; a = parentOf(a, ctx)) if (matches(a, sel, ctx, i - 1)) return true;
      return false;
    case '>': { const p = parentOf(e, ctx); return !!p && matches(p, sel, ctx, i - 1); }
    case '+': { const s = prevElement(e); return !!s && matches(s, sel, ctx, i - 1); }
    case '~':
      for (let s = prevElement(e); s; s = prevElement(s)) if (matches(s, sel, ctx, i - 1)) return true;
      return false;
  }
}

export function query(root, text, all) {
  const list = parseSelectorList(text);
  if (!list.length) throw new Error(`SyntaxError: '${text}' ist kein gültiger Selektor`);
  const ctx = { scope: root.type === 'element' ? root : null };
  const out = [];
  for (const e of root.elements()) {
    if (list.some(s => !s.pseudo && matches(e, s, ctx))) {
      if (!all) return e;
      out.push(e);
    }
  }
  return all ? out : null;
}
