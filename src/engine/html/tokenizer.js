// HTML-Tokenizer: Zeichenstrom -> Token (doctype, start, end, text, comment).
import { decodeEntities } from './entities.js';

const RAWTEXT = new Set(['script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'noscript']);
const RCDATA = new Set(['title', 'textarea']);
const isSpace = c => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';
const isAlpha = c => c !== undefined && /[a-zA-Z]/.test(c);

export function* tokenize(src, { scripting = true } = {}) {
  src = src.replace(/\r\n?/g, '\n');
  const n = src.length;
  let i = 0;

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt !== i) {
      const end = lt < 0 ? n : lt;
      yield { type: 'text', data: decodeEntities(src.slice(i, end)) };
      i = end;
      continue;
    }

    if (src.startsWith('<!--', i)) {
      // "<!-->" und "<!--->" sind laut Spec leere Kommentare.
      const short = src.startsWith('<!-->', i) ? 5 : src.startsWith('<!--->', i) ? 6 : 0;
      if (short) { yield { type: 'comment', data: '' }; i += short; continue; }
      const end = src.indexOf('-->', i + 4);
      yield { type: 'comment', data: src.slice(i + 4, end < 0 ? n : end) };
      i = end < 0 ? n : end + 3;
      continue;
    }

    const next = src[i + 1];
    if (next === '!' || next === '?') {
      let end = src.indexOf('>', i);
      if (end < 0) end = n;
      const body = src.slice(i + 2, end);
      if (/^doctype/i.test(body)) yield { type: 'doctype', data: body.slice(7).trim() || 'html' };
      else if (src.startsWith('<![CDATA[', i)) {
        const e = src.indexOf(']]>', i);
        yield { type: 'text', data: src.slice(i + 9, e < 0 ? n : e) };
        i = e < 0 ? n : e + 3;
        continue;
      } else yield { type: 'comment', data: body };
      i = end + 1;
      continue;
    }

    if (next === '/') {
      if (!isAlpha(src[i + 2])) {
        const end = src.indexOf('>', i);
        i = end < 0 ? n : end + 1;
        continue;
      }
      const t = readTag(src, i + 2);
      yield { type: 'end', tag: t.tag };
      i = t.pos;
      continue;
    }

    if (!isAlpha(next)) { yield { type: 'text', data: '<' }; i++; continue; }

    const t = readTag(src, i + 1);
    i = t.pos;
    yield { type: 'start', tag: t.tag, attrs: t.attrs, selfClosing: t.selfClosing };

    const raw = RAWTEXT.has(t.tag) && (t.tag !== 'noscript' || scripting);
    if (raw || RCDATA.has(t.tag)) {
      const re = new RegExp(`</${t.tag}(?=[\\s/>])`, 'gi');
      re.lastIndex = i;
      const m = re.exec(src);
      const end = m ? m.index : n;
      let data = src.slice(i, end);
      if (t.tag === 'textarea') data = data.replace(/^\n/, '');
      if (data) yield { type: 'text', data: raw ? data : decodeEntities(data) };
      i = end;
    }
  }
}

function readTag(src, i) {
  const n = src.length;
  let start = i;
  while (i < n && !isSpace(src[i]) && src[i] !== '>' && src[i] !== '/') i++;
  const tag = src.slice(start, i).toLowerCase();
  const attrs = new Map();
  let selfClosing = false;

  while (i < n) {
    while (i < n && isSpace(src[i])) i++;
    if (i >= n) break;
    if (src[i] === '>') { i++; break; }
    if (src[i] === '/') { selfClosing = src[i + 1] === '>'; i++; continue; }

    start = i++;
    while (i < n && !isSpace(src[i]) && src[i] !== '=' && src[i] !== '>' && src[i] !== '/') i++;
    const name = src.slice(start, i).toLowerCase();
    while (i < n && isSpace(src[i])) i++;

    let value = '';
    if (src[i] === '=') {
      i++;
      while (i < n && isSpace(src[i])) i++;
      const q = src[i];
      if (q === '"' || q === "'") {
        let end = src.indexOf(q, i + 1);
        if (end < 0) end = n;
        value = src.slice(i + 1, end);
        i = end + 1;
      } else {
        start = i;
        while (i < n && !isSpace(src[i]) && src[i] !== '>') i++;
        value = src.slice(start, i);
      }
    }
    if (!attrs.has(name)) attrs.set(name, decodeEntities(value, true));
  }
  return { tag, attrs, selfClosing, pos: Math.min(i, n) };
}
