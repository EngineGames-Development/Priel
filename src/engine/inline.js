// Inline-Formatierung: Zeilenumbruch, Grundlinien, Floats in Zeilen.
import { resolve } from './css/values.js';
import { fontOf } from './style.js';

const WS = /[ \t\n\r\f]+/g;
const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
// Wort (ggf. mit Bindestrich am Ende, danach darf umbrochen werden), Leerraum, Zeilenwechsel.
const TOKEN = /\n|[ \t]+|[^ \t\n\u200b\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef-]*-+(?=[^\s\d-])|[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|\u200b|(?:[^ \t\n\u200b\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef-]|-+(?=[\s\d-]|$))+|-/g;

export const transform = (t, s) => {
  switch (s['text-transform']) {
    case 'uppercase': return t.toUpperCase();
    case 'lowercase': return t.toLowerCase();
    case 'capitalize': return t.replace(/(^|[\s(\-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
    default: return t;
  }
};

/** Flache Folge: Text-Token, Atome, Umbrüche, Öffnen/Schließen von Inline-Boxen. */
function* items(L, container, cw) {
  let space = true; // Leerraum am Zeilenanfang fällt weg
  const stack = [[container.children, 0, null]];
  while (stack.length) {
    const top = stack.at(-1);
    if (top[1] >= top[0].length) {
      stack.pop();
      if (top[2]) yield { t: 'close', box: top[2] };
      continue;
    }
    const b = top[0][top[1]++];
    if (b.out) { yield { t: b.out, box: b }; continue; }
    if (b.inner === 'inline') {
      L.edges(b, cw);
      yield { t: 'open', box: b };
      stack.push([b.children, 0, b]);
    } else if (b.inner === 'br') { yield { t: 'br', box: b }; space = true; }
    else if (b.inner !== 'text') { yield { t: 'atom', box: b }; space = false; }
    else {
      const ws = b.style['white-space'];
      const pre = ws === 'pre' || ws === 'pre-wrap' || ws === 'break-spaces';
      let text = transform(b.text, b.style);
      if (!pre) text = ws === 'pre-line' ? text.replace(/[ \t\r\f]*\n[ \t\r\f]*/g, '\n').replace(/[ \t\r\f]+/g, ' ') : text.replace(WS, ' ');
      const wrap = ws !== 'nowrap' && ws !== 'pre';
      for (const [tok] of text.matchAll(TOKEN)) {
        if (tok === '\n') { yield { t: 'br', box: b, hard: true }; space = true; continue; }
        const isSpace = tok[0] === ' ' || tok[0] === '\t';
        if (isSpace && !pre) { if (space) continue; space = true; yield { t: 'space', box: b, text: ' ', wrap }; continue; }
        space = false;
        if (tok === '\u200b') { yield { t: 'wbr' }; continue; }
        yield isSpace ? { t: 'space', box: b, text: tok.replace(/\t/g, '        '), wrap, keep: true }
          : { t: 'word', box: b, text: tok, wrap, brk: wrap && (tok.endsWith('-') || CJK.test(tok)) };
      }
    }
  }
}

const textWidth = (L, b, text) => {
  const ls = b.style['letter-spacing'];
  return L.measure.width(fontOf(b.style), text) + (typeof ls === 'number' && ls ? ls * text.length : 0);
};

export function inlineIntrinsic(L, box) {
  let min = 0, max = 0, line = 0, word = 0, trail = 0, floats = 0;
  const endWord = () => { min = Math.max(min, word); word = 0; };
  for (const it of items(L, box, 0)) {
    switch (it.t) {
      case 'word': {
        const w = textWidth(L, it.box, it.text);
        word += w; line += w; trail = 0;
        if (it.brk) endWord();
        break;
      }
      case 'space': {
        const w = textWidth(L, it.box, it.text);
        line += w; trail = it.keep ? 0 : w;
        if (it.wrap) endWord(); else word += w;
        break;
      }
      case 'open': { const w = it.box.m[3] + it.box.b[3] + it.box.p[3]; word += w; line += w; break; }
      case 'close': { const w = it.box.m[1] + it.box.b[1] + it.box.p[1]; word += w; line += w; break; }
      case 'atom': {
        const i = L.outer(it.box);
        if (box.style['white-space'] !== 'nowrap') endWord();
        word += i.min; line += i.max; trail = 0;
        if (box.style['white-space'] !== 'nowrap') endWord();
        break;
      }
      case 'float': { const i = L.outer(it.box); floats += i.max; min = Math.max(min, i.min); break; }
      case 'wbr': endWord(); break;
      case 'br': endWord(); max = Math.max(max, line - trail); line = trail = 0; break;
    }
  }
  endWord();
  return { min: Math.ceil(min * 64) / 64, max: Math.ceil((Math.max(max, line - trail) + floats) * 64) / 64 };
}

export function layoutInline(L, box, cw, x0, y0) {
  const s = box.style;
  const lines = box.lines = [];
  const strutFont = L.measure.metrics(fontOf(s));
  const strutLH = L.lineHeight(s);
  let y = y0;
  let open = []; // offene Inline-Boxen über Zeilen hinweg
  let frags = [], x = 0, brk = 0, l = x0, r = x0 + cw;
  let indent = resolve(s['text-indent'], cw);
  let hasContent = false;

  const edgesAt = () => { [l, r] = L.floatEdges(box, y, 1, x0, x0 + cw); };
  edgesAt();

  const finish = forced => {
    // Leerraum am Zeilenende entfernen
    for (let i = frags.length - 1; i >= 0; i--) {
      const f = frags[i];
      if (f.t === 'close' || f.t === 'open') continue;
      if (f.t === 'space' && !f.keep) { x -= f.w; frags.splice(i, 1); } else break;
    }
    if (!frags.length && !forced) return;
    if (!hasContent && !forced && !frags.some(f => f.w > 0)) {
      open = trackOpen(open, frags);
      frags = []; x = 0; brk = 0;
      return;
    }
    const line = closeLine(L, box, frags, open, { x, l, r, y, indent, strutFont, strutLH });
    open = line.open;
    lines.push(line);
    y += line.h;
    frags = []; x = 0; brk = 0; indent = 0; hasContent = false;
    edgesAt();
  };

  const place = f => {
    // Kein Platz: zum letzten erlaubten Umbruch zurück.
    if (x + indent + f.w > r - l + 0.01 && f.wrap !== false && hasContent) {
      if (brk > 0 && frags.slice(0, brk).some(g => g.t !== 'open' && g.t !== 'close')) {
        const rest = frags.splice(brk);
        x -= rest.reduce((a, g) => a + g.w, 0);
        finish(true);
        frags = rest;
        x = rest.reduce((a, g) => a + g.w, 0);
        hasContent = rest.some(g => g.t !== 'open' && g.t !== 'close');
      }
    }
    // Zeile neben Floats zu schmal: unter das nächste Float rutschen.
    while (!hasContent && x + f.w > r - l + 0.01 && r - l < cw) {
      const n = L.nextFloatBottom(box, y);
      if (n === null) break;
      y = n;
      edgesAt();
    }
    frags.push(f);
    x += f.w;
    hasContent = true;
  };

  for (const it of items(L, box, cw)) {
    switch (it.t) {
      case 'space': {
        if (!hasContent && !it.keep) break;
        const f = { t: 'space', box: it.box, text: it.text, w: textWidth(L, it.box, it.text), keep: it.keep };
        frags.push(f); x += f.w; hasContent = true;
        if (it.wrap) brk = frags.length;
        break;
      }
      case 'word': {
        const w = textWidth(L, it.box, it.text);
        const st = it.box.style;
        const anywhere = st['word-break'] === 'break-all' || st['word-break'] === 'break-word' || st['overflow-wrap'] === 'break-word' || st['overflow-wrap'] === 'anywhere';
        if (anywhere && it.wrap && w > r - l) {
          let rest = [...it.text];
          while (rest.length) {
            let n = 1;
            const room = r - l - (rest.length === it.text.length ? x : 0);
            while (n < rest.length && textWidth(L, it.box, rest.slice(0, n + 1).join('')) <= room) n++;
            const part = rest.slice(0, n).join('');
            place({ t: 'word', box: it.box, text: part, w: textWidth(L, it.box, part) });
            rest = rest.slice(n);
            brk = frags.length;
          }
          break;
        }
        place({ t: 'word', box: it.box, text: it.text, w, wrap: it.wrap });
        if (it.brk) brk = frags.length;
        break;
      }
      case 'wbr': brk = frags.length; break;
      case 'open': { const b = it.box; const w = b.m[3] + b.b[3] + b.p[3]; frags.push({ t: 'open', box: b, w }); x += w; break; }
      case 'close': { const b = it.box; const w = b.m[1] + b.b[1] + b.p[1]; frags.push({ t: 'close', box: b, w }); x += w; break; }
      case 'atom': {
        const b = it.box;
        const wrap = s['white-space'] !== 'nowrap';
        L.layout(b, cw, { shrink: true, cbH: null });
        if (wrap) brk = frags.length;
        place({ t: 'atom', box: b, w: b.w + b.m[1] + b.m[3], wrap });
        if (wrap) brk = frags.length;
        box.placed.push(b);
        break;
      }
      case 'br':
        frags.push({ t: 'word', box: it.box.inner === 'text' ? it.box : { style: it.box.style, inner: 'text', parent: it.box.parent }, text: '', w: 0 });
        finish(true);
        if (it.box.style.clear !== 'none') { y = Math.max(y, L.clearance(box, it.box.style.clear)); edgesAt(); }
        break;
      case 'float': {
        const b = it.box;
        L.layout(b, cw, { shrink: true, cbH: null });
        const fits = b.w + b.m[1] + b.m[3] <= r - l - x;
        L.placeFloat(box, b, x0, cw, fits || !hasContent ? y : y + strutLH);
        box.placed.push(b);
        edgesAt();
        break;
      }
      case 'abs': L.addAbs(it.box, box, l + x, y); break;
    }
  }
  finish(false);
  return y - y0;
}

function trackOpen(open, frags) {
  const o = [...open];
  for (const f of frags) { if (f.t === 'open') o.push(f.box); else if (f.t === 'close') o.splice(o.indexOf(f.box), 1); }
  return o;
}

/** Versatz der Grundlinie durch vertical-align der umgebenden Inline-Boxen. */
function shiftOf(L, b, container) {
  let d = 0;
  for (; b && b !== container; b = b.parent) {
    if (b.inner === 'text') continue;
    const v = b.style['vertical-align'];
    const pf = (b.parent || container).style['font-size'];
    if (v === 'sub') d += pf * 0.2;
    else if (v === 'super') d -= pf * 0.34;
    else if (typeof v === 'number') d -= v;
    else if (typeof v === 'object') d -= resolve(v, L.lineHeight(b.style));
  }
  return d;
}

function closeLine(L, box, frags, open, { x, l, r, y, indent, strutFont, strutLH }) {
  let asc = strutFont.asc + (strutLH - strutFont.asc - strutFont.desc) / 2;
  let desc = strutLH - asc;
  let tall = 0;
  for (const f of frags) {
    const b = f.box, st = b.style;
    if (f.t === 'atom') {
      const h = b.h + b.m[0] + b.m[2];
      const v = st['vertical-align'];
      const par = L.measure.metrics(fontOf((b.parent || box).style));
      if (v === 'top' || v === 'bottom') { f.align = v; tall = Math.max(tall, h); continue; }
      let up; // Abstand Oberkante -> Grundlinie der Zeile
      if (v === 'middle') up = h / 2 + (b.parent || box).style['font-size'] * 0.25;
      else if (v === 'text-top') up = par.asc;
      else if (v === 'text-bottom') up = h - par.desc;
      else up = b.m[0] + (atomBaseline(L, b) ?? b.h + b.m[2]) - shiftOf(L, b, box);
      f.up = up;
      asc = Math.max(asc, up);
      desc = Math.max(desc, h - up);
    } else {
      const m = L.measure.metrics(fontOf(st));
      const lh = L.lineHeight(st);
      f.shift = shiftOf(L, b, box);
      f.asc = m.asc; f.fh = m.asc + m.desc;
      if (f.t === 'open' || f.t === 'close') continue;
      const a = m.asc + (lh - m.asc - m.desc) / 2;
      asc = Math.max(asc, a - f.shift);
      desc = Math.max(desc, lh - a + f.shift);
    }
  }
  if (tall > asc + desc) desc = tall - asc;
  const h = asc + desc, base = y + asc;

  let align = box.style['text-align'];
  if (align === 'start' || align === 'justify') align = 'left';
  if (align === '-webkit-center') align = 'center';
  const free = Math.max(0, r - l - x - indent);
  let cx = l + indent + (align === 'center' ? free / 2 : align === 'right' || align === 'end' || align === '-webkit-right' ? free : 0);

  const out = [], boxes = [];
  const starts = new Map(open.map(b => [b, { x: cx, first: false }]));
  const stack = [...open];
  const emit = (b, end, last) => {
    const st = starts.get(b);
    const m = L.measure.metrics(fontOf(b.style));
    const sh = shiftOf(L, b, box);
    boxes.push({
      t: 'ibox', box: b, first: st.first, last, x: st.x, w: Math.max(0, end - st.x),
      y: base + sh - m.asc - b.p[0] - b.b[0], h: m.asc + m.desc + b.p[0] + b.p[2] + b.b[0] + b.b[2], base,
    });
  };
  for (const f of frags) {
    if (f.t === 'open') { starts.set(f.box, { x: cx + f.box.m[3], first: true }); stack.push(f.box); cx += f.w; continue; }
    if (f.t === 'close') { cx += f.w; emit(f.box, cx - f.box.m[1], true); stack.splice(stack.indexOf(f.box), 1); continue; }
    if (f.t === 'atom') {
      const b = f.box, full = b.h + b.m[0] + b.m[2];
      b.x = cx + b.m[3];
      b.y = (f.align === 'top' ? y : f.align === 'bottom' ? y + h - full : base - f.up) + b.m[0];
      out.push({ t: 'atom', box: b, x: b.x, y: b.y, w: b.w, h: b.h, base });
    } else {
      const last = out.at(-1);
      if (last?.t === 'text' && last.box === f.box) { last.text += f.text; last.w += f.w; } else {
        out.push({ t: 'text', box: f.box, text: f.text, x: cx, w: f.w, y: base + f.shift - f.asc, h: f.fh, base: base + f.shift });
      }
    }
    cx += f.w;
  }
  for (const b of stack) emit(b, cx, false);
  // Äußere Inline-Boxen zuerst zeichnen.
  const depth = b => { let d = 0; for (; b; b = b.parent) d++; return d; };
  boxes.sort((a, b) => depth(a.box) - depth(b.box));
  return { y, h, base, frags: [...boxes, ...out], open: stack };
}

function atomBaseline(L, b) {
  if (b.inner === 'replaced') {
    const t = b.node.tag;
    if (t === 'img' || t === 'svg' || t === 'video') return null;
    const ty = b.node.get('type');
    if (ty === 'checkbox' || ty === 'radio') return b.h;
    const m = L.measure.metrics(fontOf(b.style));
    if (t === 'textarea') return null;
    return (b.h + m.asc - m.desc) / 2;
  }
  if (b.style['overflow-x'] !== 'visible' && b.inner === 'flow') return null;
  return baselineOf(b, b.inner !== 'flow');
}

/** Grundlinie der ersten bzw. letzten Zeile, relativ zur Border-Box. */
export function baselineOf(b, first = true) {
  if (b.lines) {
    const l = first ? b.lines[0] : b.lines.at(-1);
    return l ? l.base : null;
  }
  const kids = first ? b.children : [...b.children].reverse();
  for (const c of kids) {
    if (c.out) continue;
    const v = baselineOf(c, first);
    if (v !== null) return v + c.y;
  }
  return null;
}
