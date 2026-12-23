// <iframe>: eine eigene Page mit eigener JavaScript-Umgebung, die in ihr Element zeichnet.
// Fremde Seiten im Rahmen bekommen weder Cookies noch dauerhaften Speicher.
import { resolveURL, originOf, mayLoad } from './net.js';

const MAX_FRAMES = 8, MAX_DEPTH = 2;
const site = u => { try { return new URL(u).hostname.split('.').slice(-2).join('.'); } catch { return ''; } };

/** X-Frame-Options und CSP frame-ancestors. */
export function mayFrame(headers, url, parents) {
  const all = Object.entries(headers).filter(([k]) => k.toLowerCase() === 'content-security-policy').map(e => e[1]).join(';');
  const fa = /(?:^|[;,])\s*frame-ancestors\s+([^;,]+)/i.exec(all);
  if (fa) {
    const list = fa[1].trim().split(/\s+/);
    return parents.every(p => {
      const u = new URL(p);
      return list.some(s => {
        if (s === '*') return true;
        if (/^'self'$/i.test(s)) return originOf(p) === originOf(url);
        if (s.startsWith("'")) return false;
        if (/^[a-z][\w+.-]*:$/i.test(s)) return u.protocol === s.toLowerCase();
        const m = /^(?:([a-z][\w+.-]*):\/\/)?(\*\.)?([^:/]+)(?::(\d+|\*))?/i.exec(s);
        if (!m || (m[1] && m[1].toLowerCase() + ':' !== u.protocol && !(m[1] === 'http' && u.protocol === 'https:'))) return false;
        const h = m[3].toLowerCase();
        return m[2] ? u.hostname.endsWith('.' + h) : u.hostname === h;
      });
    });
  }
  const x = (headers['x-frame-options'] || '').toLowerCase();
  if (/deny/.test(x)) return false;
  if (/sameorigin/.test(x)) return parents.every(p => originOf(p) === originOf(url));
  return true;
}

const wantsSrc = el => (el.has('srcdoc') ? 'srcdoc:' + el.get('srcdoc') : el.get('src') || 'about:blank');

/** Rahmen anlegen, sobald er in die Nähe des sichtbaren Bereichs kommt. */
export function syncFrame(page, el, Page) {
  const want = wantsSrc(el);
  if (el._frame && el._frameSrc === want) return;
  const r = page.rect(el);
  if (!r || r.w < 2 || r.h < 2 || r.y > page.scroll.y + page.viewport.height * 2) return;
  el._frame?.dispose(); el._frame = null;
  el._frameSrc = want;
  if (want === 'about:blank' || page.depth >= MAX_DEPTH || page.frames.size >= MAX_FRAMES) return;
  const url = el.has('srcdoc') ? page.url : resolveURL(want, page.base);
  if (!url || !/^(https?|data|about):/.test(url) || (!el.has('srcdoc') && !mayLoad(page.url, url))) return;
  open(page, el, Page, url, { html: el.has('srcdoc') ? el.get('srcdoc') : undefined });
}

function open(page, el, Page, url, req) {
  el._frame?.dispose();
  const box = el.has('sandbox') ? el.get('sandbox').toLowerCase().split(/\s+/) : null;
  const top = page.top || page;
  const foreign = u => site(u) !== site(top.url) || !!(box && !box.includes('allow-same-origin')) || !!page.foreign;
  const mem = new Map();
  let child;
  const host = Object.create(page.host, Object.getOwnPropertyDescriptors({
    fetch: async r => {
      const res = await page.host.fetch({ ...r, page: r.url === url ? page.url : r.page, credentials: foreign(child.url || url) ? 'omit' : r.credentials });
      return res;
    },
    cookies: async u => foreign(u) ? [] : page.host.cookies?.(u) ?? [],
    setCookie: (...a) => foreign(child.url) ? undefined : page.host.setCookie?.(...a),
    storage: o => foreign(child.url) ? mem : page.host.storage(o),
    storageChanged: () => { if (!foreign(child.url)) page.host.storageChanged?.(); },
    navigate: (u, o) => { if (el._frame === child) open(page, el, Page, u, o || {}); },
    openTab: u => { if (!box || box.includes('allow-popups')) page.host.openTab(u); },
    setURL() {}, go() {},
    select: (o, done) => { const r = page.rect(el); if (r) page.host.select({ ...o, rect: { ...o.rect, x: o.rect.x + r.x - page.scroll.x, y: o.rect.y + r.y - page.scroll.y } }, done); },
    onUpdate: what => {
      if (child.disposed) return;
      if (what === 'console') { const c = child.console.at(-1); if (c?.level === 'error') page.log('warn', `Rahmen ${originOf(child.url) || ''}: ${c.text.split('\n')[0]}`); }
      if (what === 'frame' || what === 'scroll') page.host.onUpdate('scroll');
    },
  }));
  child = el._frame = new Page(host);
  child.parent = page; child.top = top; child.element = el; child.depth = page.depth + 1;
  child.noScript = !!(box && !box.includes('allow-scripts'));
  child.foreign = foreign(url);
  page.frames.add(child);
  child.resizeTo(page.rect(el));
  const parents = [];
  for (let p = page; p; p = p.parent) parents.push(p.url);
  child.allowed = (headers, u) => mayFrame(headers, u, parents);
  child.load(url, req).catch(e => { if (!child.disposed) return child.load(url, { html: `<body style="font:14px system-ui;color:#555;padding:12px">Eingebettete Seite nicht geladen: ${String(e.message).replace(/</g, '&lt;')}` }); })
    .then(() => { if (!child.disposed && !page.disposed) page.fire(el, 'load', {}); }, () => {});
}
