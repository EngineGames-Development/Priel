// CSS-Parser: Text -> Regeln. Liefert { rules, stats }, At-Regeln werden beim Parsen
// ausgewertet bzw. (bei @media) als Bedingung an die Regel gehängt.
import { parseSelectorList } from './selectors.js';
import { expandDeclaration } from './values.js';

const stripComments = s => s.replace(/\/\*[^]*?(?:\*\/|$)/g, ' ').replace(/<!--|-->/g, ' ');

/** Index hinter dem Zeichen aus `stops`, unter Beachtung von Strings und Klammern. */
function scan(s, i, stops) {
  let depth = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '"' || c === "'") {
      for (i++; i < s.length && s[i] !== c && s[i] !== '\n'; i++) if (s[i] === '\\') i++;
      continue;
    }
    if (depth === 0 && stops.includes(c)) return i;
    if (c === '(' || c === '[') depth++;
    else if ((c === ')' || c === ']') && depth) depth--;
  }
  return s.length;
}

function blockEnd(s, i) {
  let depth = 1;
  while (i < s.length) {
    i = scan(s, i, '{}');
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return i;
    i++;
  }
  return s.length;
}

export function parseDeclarations(body, nested) {
  const out = [];
  let i = 0;
  while (i < body.length) {
    const e = scan(body, i, ';{');
    if (body[e] === '{') { // CSS-Nesting
      const end = blockEnd(body, e + 1);
      nested?.(body.slice(i, e).trim(), body.slice(e + 1, end));
      i = end + 1;
      continue;
    }
    const d = body.slice(i, e);
    i = e + 1;
    const c = d.indexOf(':');
    if (c < 1) continue;
    let name = d.slice(0, c).trim();
    if (!name.startsWith('--')) name = name.toLowerCase();
    let value = d.slice(c + 1).trim();
    let important = false;
    const m = /\s*!\s*important$/i.exec(value);
    if (m) { important = true; value = value.slice(0, m.index); }
    if (!value && !name.startsWith('--')) continue;
    for (const [n, v] of expandDeclaration(name, value)) out.push({ name: n, value: v, important });
  }
  return out;
}

export function parseCSS(text, { origin = 'author', href = '' } = {}) {
  const sheet = { rules: [], imports: [], fonts: [], keyframes: new Map(), origin, href };
  parseRules(stripComments(text), sheet, [], null);
  return sheet;
}

function parseRules(s, sheet, media, parentSel) {
  let i = 0;
  while (i < s.length) {
    while (i < s.length && /[\s;}]/.test(s[i])) i++;
    if (i >= s.length) return;
    const e = scan(s, i, s[i] === '@' ? '{;' : '{');
    const prelude = s.slice(i, e).trim();
    if (s[e] !== '{') {
      const m = /^@import\s+(?:url\(\s*)?["']?([^"')\s]+)["']?\s*\)?\s*(.*)$/i.exec(prelude);
      if (m && !sheet.rules.length) sheet.imports.push({ url: m[1], media: m[2] });
      i = e + 1;
      continue;
    }
    const end = blockEnd(s, e + 1);
    const body = s.slice(e + 1, end);
    i = end + 1;
    parseBlock(prelude, body, sheet, media, parentSel);
  }
}

function parseBlock(prelude, body, sheet, media, parentSel) {
  if (prelude[0] === '@') {
    const m = /^@([\w-]+)\s*([^]*)$/.exec(prelude);
    const name = m?.[1].toLowerCase();
    const inner = md => parentSel ? addRule(parentSel, body, sheet, md) : parseRules(body, sheet, md, null);
    if (name === 'media') inner([...media, m[2]]);
    else if (name === 'layer') inner(media);
    else if (name === 'supports' && supports(m[2])) inner(media);
    else if (name === 'font-face') {
      const d = Object.fromEntries(parseDeclarations(body).map(x => [x.name, x.value]));
      if (d['font-family'] && d.src) sheet.fonts.push(d);
    } else if (name === 'keyframes' || name === '-webkit-keyframes') {
      // Animationen laufen nicht; gemerkt wird nur der Endzustand für fill-mode forwards.
      const steps = [];
      parseDeclarations(body, (sel, b) => { if (/(^|,)\s*(to|100%)\s*(,|$)/i.test(sel)) steps.push(...parseDeclarations(b)); });
      sheet.keyframes.set(m[2].trim().replace(/["']/g, ''), steps);
    }
    return; // @container, @page … werden übersprungen
  }
  if (parentSel) {
    const p = `:is(${parentSel})`;
    prelude = prelude.includes('&') ? prelude.replace(/&/g, p) : `${p} ${prelude}`;
  }
  addRule(prelude, body, sheet, media);
}

function addRule(selText, body, sheet, media) {
  const later = [];
  const decls = parseDeclarations(body, (pre, b) => later.push([pre, b]));
  if (decls.length) {
    const selectors = parseSelectorList(selText);
    if (selectors.length) sheet.rules.push({ selText, selectors, decls, media, sheet });
  }
  for (const [pre, b] of later) parseBlock(pre, b, sheet, media, selText);
}

function supports(cond) {
  cond = cond.trim();
  if (/^not\b/i.test(cond)) return !supports(cond.slice(3));
  if (/^selector\(/i.test(cond)) return parseSelectorList(cond.slice(9, -1)).length > 0;
  return [...cond.matchAll(/\(\s*([\w-]+)\s*:\s*([^()]*(?:\([^()]*\)[^()]*)*)\)/g)]
    .every(([, n, v]) => [...expandDeclaration(n.toLowerCase(), v.trim())].length > 0);
}

/** env: { width, height, dark } */
export function matchMedia(query, env) {
  return query.split(',').some(q => {
    q = q.trim().toLowerCase();
    if (!q) return true;
    let neg = false;
    if (/^not\s/.test(q)) { neg = true; q = q.slice(4).trim(); }
    q = q.replace(/^only\s+/, '');
    const ok = q.split(/\s+and\s+/).every(part => {
      part = part.trim();
      if (part[0] !== '(') return part === 'screen' || part === 'all';
      return part.replace(/^\(|\)$/g, '').split(/\)\s*or\s*\(/).some(f => mediaFeature(f, env));
    });
    return ok !== neg;
  });
}

const mpx = v => parseFloat(v) * (/r?em$/.test(v.trim()) ? 16 : 1);

function mediaFeature(f, env) {
  f = f.trim();
  if (/^not\s/.test(f)) return !mediaFeature(f.slice(4).replace(/^\s*\(|\)\s*$/g, ''), env);
  const range = /^(?:([\d.]+\w*)\s*(<=?)\s*)?(width|height)\s*(?:(<=?|>=?|=)\s*([\d.]+\w*))?$/.exec(f);
  if (range && (range[1] || range[5])) {
    const v = env[range[3]];
    const cmp = (a, op, b) => op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : a === b;
    return (!range[1] || cmp(mpx(range[1]), range[2], v)) && (!range[5] || cmp(v, range[4], mpx(range[5])));
  }
  const [name, val = ''] = f.split(':').map(x => x.trim());
  switch (name) {
    case 'min-width': return env.width >= mpx(val);
    case 'max-width': return env.width <= mpx(val);
    case 'min-height': return env.height >= mpx(val);
    case 'max-height': return env.height <= mpx(val);
    case 'orientation': return (env.width >= env.height) === (val === 'landscape');
    case 'prefers-color-scheme': return val === (env.dark ? 'dark' : 'light');
    case 'hover': case 'any-hover': return val !== 'none';
    case 'pointer': case 'any-pointer': return val === 'fine' || val === '';
    case 'color': return true;
    case 'prefers-reduced-motion': return val === 'reduce' || val === ''; // Animationen gibt es hier nicht.
    default: return false;
  }
}
