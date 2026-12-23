// Page: verbindet alle Stufen zu einer Pipeline und verarbeitet Eingaben.
//   Bytes -> Tokenizer -> DOM -> CSSOM -> Style -> Boxen -> Layout -> Display List -> Raster
import { parseHTML, parseFragment } from './html/parser.js';
import { Element, Text, Comment, Node, rootOf, up, connected, assigned, slotOf } from './dom.js';
import { parseCSS, matchMedia, parseDeclarations } from './css/parser.js';
import { query, matches, parseSelectorList, splitTop } from './css/selectors.js';
import { StyleEngine, inlineStyle, computedText, fontOf } from './style.js';
import { buildTree } from './boxes.js';
import { Layout } from './layout.js';
import { buildDisplayList, hitTest, raster } from './paint.js';
import { JSRuntime, dynamicImports } from './js/runtime.js';
import { Canvases } from './canvas.js';
import { syncFrame } from './frames.js';
import { resolveURL, mayLoad, corsAllows, decodeText, originOf } from './net.js';

const JS_TYPES = /^(|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript|application\/x-javascript|module)$/i;
const TEXT_INPUT = n => n.tag === 'textarea' || (n.tag === 'input' && !/^(checkbox|radio|submit|button|reset|image|hidden|file|range|color)$/i.test(n.get('type') || 'text'));
const NODE_TYPE = { element: 1, text: 3, comment: 8, document: 9, doctype: 10, fragment: 11 };
/** HTML erlaubt Attribute ohne Wert und beliebige Namen, XML nicht. */
const toXML = s => s.replace(/&nbsp;/g, '&#160;').replace(/<([a-zA-Z][\w:-]*)((?:\s+[^\s=>"'/]+(?:="[^"]*")?)*)\s*(\/?)>/g, (_, tag, attrs, end) => `<${tag}${attrs.replace(/\s+([^\s=>"'/]+)(?:="([^"]*)")?/g, (_, n, v = '') => /^((xlink|xml|xmlns):)?[A-Za-z_][\w.-]*$/.test(n) ? ` ${n}="${v.replace(/</g, '&lt;')}"` : '')}${end}>`);
const SVG_CASE = ['viewBox', 'preserveAspectRatio', 'gradientUnits', 'gradientTransform', 'patternUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'stdDeviation', 'linearGradient', 'radialGradient', 'clipPath', 'spreadMethod', 'markerWidth', 'markerHeight', 'refX', 'refY', 'feGaussianBlur', 'feOffset', 'feMerge', 'feMergeNode', 'feBlend', 'feColorMatrix', 'foreignObject', 'textPath', 'pathLength'];

export class Page {
  /**
   * host: { fetch(req), loadImage(bytes, type), measure, requestFrame(fn), onUpdate(what),
   *         navigate(url, opts), openTab(url), setURL(url, replace), go(n), storage(origin), dialog(kind, text), select(node, rect, done), userAgent }
   */
  constructor(host) {
    this.host = host;
    this.uid = `p${++pageNo}`;
    this.viewport = { width: 800, height: 600 };
    this.scroll = { x: 0, y: 0 };
    this.state = { hover: new Set(), active: new Set(), focus: null };
    this.metrics = {};
    this.console = [];
    this.requests = [];
    this.images = new Map();
    this.ids = new Map();
    this.nextId = 1;
    this.doc = null;
    this.list = { ops: [], background: '#fff' };
    this.docSize = { width: 0, height: 0 };
    this.dirty = false;
    this.disposed = false;
    this.ready = 'loading';
    this.t0 = performance.now();
    this.session = new Map();
    this.stale = new Set();
    this.fonts = new Map();
    this.fontJobs = new Map();
    this.modules = new Map();
    this.moduleJobs = new Map(); this.moduleDeps = new Map();
    this.importMap = {};
    this.cookies = new Map();
    this.canvases = new Canvases(this);
    this.frames = new Set();
    this.depth = 0;
    this.sheetCache = new Map();
    this.bodies = new Map(); // Antworten von fetch(), bis das Skript sie abholt
    this.histState = null;
  }

  get title() { return this.doc?.title || ''; }

  log(level, text) {
    if (level === 'clear') this.console = [];
    else this.console.push({ level, text, time: Date.now() });
    if (this.console.length > 1000) this.console.shift();
    this.host.onUpdate('console');
  }

  // ---------- Netzwerk ----------
  async request(url, kind, init = {}) {
    const entry = { url, kind, method: init.method || 'GET', status: 0, size: 0, start: performance.now() - this.t0, time: null, type: '' };
    this.requests.push(entry);
    this.host.onUpdate('network');
    try {
      if (kind !== 'document' && !mayLoad(this.url, url)) throw new Error('Vom Sicherheitsmodell blockiert');
      const same = originOf(url) === originOf(this.url);
      const res = await this.host.fetch({ url, method: init.method || 'GET', headers: init.headers, body: init.body, page: this.url, credentials: kind === 'document' || (same && init.credentials !== 'omit') ? 'include' : 'omit' });
      Object.assign(entry, { status: res.status, size: res.body.length, type: (res.headers['content-type'] || '').split(';')[0], finalUrl: res.url });
      if (kind !== 'document' && !mayLoad(this.url, res.url)) throw new Error('Umleitung blockiert');
      return res;
    } catch (e) {
      entry.error = e.message;
      throw e;
    } finally {
      entry.time = performance.now() - this.t0 - entry.start;
      this.host.onUpdate('network');
    }
  }

  /** document.cookie ist synchron, deshalb liegt eine Kopie des Cookie-Speichers bei der Seite. */
  async readCookies(url = this.url) {
    if (this.host.cookies && /^https?:/.test(url)) this.cookies = new Map(await this.host.cookies(url).catch(() => []));
  }

  // ---------- Laden ----------
  async load(url, { method, body, headers, html } = {}) {
    this.url = url;
    let text = html;
    if (text === undefined) {
      const t = performance.now();
      const res = await this.request(url, 'document', { method, body, headers });
      this.metrics.network = performance.now() - t;
      await this.readCookies(res.url);
      if (this.disposed) return;
      const hash = url.includes('#') ? url.slice(url.indexOf('#')) : '';
      this.url = res.url.includes('#') ? res.url : res.url + hash;
      const type = (res.headers['content-type'] || 'text/html').split(';')[0].trim().toLowerCase();
      this.status = res.status;
      if (this.allowed && !this.allowed(res.headers, this.url)) throw new Error('Die Seite erlaubt keine Einbettung');
      if (/^image\//.test(type)) text = `<title>${esc(this.url.split('/').pop())}</title><body style="margin:0;background:#15151c;text-align:center"><img src="${esc(this.url)}" style="max-width:100%">`;
      else if (/html|xhtml/.test(type)) text = decodeText(res.body, res.headers['content-type']);
      else if (/^text\/|json|javascript|xml/.test(type)) text = `<title>${esc(this.url.split('/').pop())}</title><pre style="white-space:pre-wrap">${esc(decodeText(res.body, res.headers['content-type']))}</pre>`;
      else text = `<title>Nicht darstellbar</title><body style="font-family:system-ui;margin:60px"><h2>Dieser Dateityp wird nicht dargestellt</h2><p>${esc(type)}, ${res.body.length} Bytes.<p>Im Chromium-Modus kannst du die Adresse herunterladen.`;
    }

    let t = performance.now();
    const doc = this.doc = parseHTML(text, this.url);
    this.metrics.parse = performance.now() - t;
    this.metrics.bytes = text.length;
    const baseEl = query(doc, 'base[href]', false);
    this.base = (baseEl && resolveURL(baseEl.get('href'), this.url)) || this.url;
    doc.onMutate = (n, kind) => this.invalidate(n, kind);
    if (this.noScript) for (const e of doc.elements()) if (e.tag === 'script') e._ran = true;
    this.host.onUpdate('title');

    const refresh = query(doc, 'meta[http-equiv="refresh" i]', false)?.get('content');
    const m = /^\s*([\d.]+)\s*[;,]\s*url\s*=\s*['"]?([^'"]+)/i.exec(refresh || '');
    if (m) this.refreshTimer = setTimeout(() => this.navigate(m[2], { replace: true }), Math.min(m[1] * 1000, 2 ** 31 - 1));

    // Skripte parallel zu den Stylesheets laden, ausgeführt wird in Dokumentreihenfolge.
    const scripts = [...doc.elements()].filter(e => e.tag === 'script' && !this.noScript && JS_TYPES.test((e.get('type') || '').trim()) && !e.has('nomodule'));
    for (const s of scripts) { s._ran = true; if (s.get('src') && s.get('type') !== 'module') s._code = this.fetchScript(s); }
    const im = [...doc.elements()].find(e => e.tag === 'script' && e.get('type') === 'importmap');
    if (im) try { this.importMap = JSON.parse(im.text); } catch { this.log('error', 'Import-Map ist kein gültiges JSON'); }
    let limit;
    await Promise.race([this.loadSheets(), new Promise(r => { limit = setTimeout(r, 5000); })]);
    clearTimeout(limit);
    if (this.disposed) return;
    this.ready = 'interactive';
    this.update();

    if (!this.noScript) try {
      this.js = await JSRuntime.create(this.hostOps(), e => this.log('error', e), { source: u => { const m = this.modules.get(u); return m && dynamicImports(m, u, this.js.bases); }, resolve: (x, b) => this.resolveModule(x, b) });
    } catch (e) { this.log('error', 'JavaScript-Engine nicht verfügbar: ' + e.message); }
    if (this.disposed) { this.js?.dispose(); return; }
    t = performance.now();
    this.metrics.script = 0;
    const late = s => s.get('src') ? s.has('defer') || s.has('async') || s.get('type') === 'module' : s.get('type') === 'module';
    for (const s of [...scripts.filter(s => !late(s)), ...scripts.filter(late)]) {
      await this.runScript(s);
      await new Promise(r => setTimeout(r)); // Oberfläche zwischendurch bedienbar halten
      if (this.disposed) return;
    }
    if (this.disposed) return;
    this.fire(doc, 'readystatechange', {});
    this.fire(doc, 'DOMContentLoaded', { bubbles: true });
    await Promise.allSettled([...this.images.values()].map(i => i.promise));
    if (this.disposed) return;
    this.ready = 'complete';
    this.fire(doc, 'readystatechange', {});
    this.fire(null, 'load', {});
    this.metrics.load = performance.now() - this.t0;
    this.flush();
    const h = this.url.split('#')[1];
    if (h && !this.scroll.y) this.toFragment(h);
    this.host.onUpdate('load');
  }

  async fetchScript(s) {
    const url = resolveURL(s.get('src'), this.base);
    try {
      if (!url) throw new Error('ungültige Adresse');
      const r = await this.request(url, 'script');
      if (r.status >= 400) throw new Error('HTTP ' + r.status);
      return { url, text: decodeText(r.body, r.headers['content-type']) };
    } catch (e) { this.log('error', `Skript nicht geladen: ${s.get('src')} (${e.message})`); return null; }
  }

  async runScript(s) {
    s._ran = true;
    const src = s.get('src');
    if ((s.get('type') || '').trim().toLowerCase() === 'module') {
      const url = src ? resolveURL(src, this.base) : `${this.url.split('#')[0]}#modul-${this.modules.size}`;
      if (!url) return;
      await this.loadModule(url, src ? undefined : s.text);
      if (this.disposed || !this.js) return;
      const t = performance.now(), ok = this.modules.get(url) !== null;
      // Über import ausführen: jedes Modul läuft genau einmal, auch wenn es mehrfach eingebunden ist.
      if (ok) this.js.eval(`import ${JSON.stringify(url)};`, this.url, { module: true });
      this.metrics.script = (this.metrics.script || 0) + performance.now() - t;
      if (src) this.fire(s, ok ? 'load' : 'error', {});
      return;
    }
    const code = src ? await (s._code ??= this.fetchScript(s)) : { url: this.url + ' (inline)', text: s.text };
    if (this.disposed || !this.js) return;
    if (!code) { this.fire(s, 'error', {}); return; }
    const t = performance.now();
    this.currentScript = s;
    const names = ids(this.doc);
    if (names.length) this.js.call('__names', names);
    this.js.eval(code.text, code.url);
    this.currentScript = null;
    this.metrics.script = (this.metrics.script || 0) + performance.now() - t;
    if (src) this.fire(s, 'load', {});
  }

  // ---------- Stylesheets ----------
  loadSheets(root = this.doc) {
    const jobs = [];
    for (const e of root.elements()) {
      if (e.tag !== 'link' || e._sheetUrl || !/\bstylesheet\b/i.test(e.get('rel') || '') || !e.get('href') || e.has('disabled') || /alternate/i.test(e.get('rel'))) continue;
      const url = resolveURL(e.get('href'), this.base);
      if (!url) continue;
      e._sheetUrl = url;
      jobs.push(this.fetchSheet(url, 0).then(sheets => {
        e._sheets = sheets;
        const r = rootOf(e);
        this.invalidate(r.host || null);
        if (this.js) this.fire(e, 'load', {});
      }));
    }
    return Promise.all(jobs);
  }

  async fetchSheet(url, depth, media = '') {
    try {
      const r = await this.request(url, 'stylesheet');
      if (r.status >= 400) return [];
      const t = performance.now();
      const sheet = parseCSS(decodeText(r.body, r.headers['content-type']), { href: r.url });
      this.metrics.css = (this.metrics.css || 0) + performance.now() - t;
      sheet.media = media;
      const imports = depth < 4 ? await Promise.all(sheet.imports.map(i => { const u = resolveURL(i.url, r.url); return u ? this.fetchSheet(u, depth + 1, i.media) : []; })) : [];
      return [...imports.flat(), sheet];
    } catch (e) { this.log('warn', `Stylesheet nicht geladen: ${url} (${e.message})`); return []; }
  }

  sheets(root = this.doc) {
    const out = [];
    let missing = false;
    for (const e of root.elements()) {
      if (e.tag === 'style') {
        const text = e.text;
        if (e._cssText !== text) {
          e._cssText = text;
          e._cssom = null;
          // Viele Komponenten bringen denselben Text mit: nur einmal zerlegen.
          let s = this.sheetCache.get(text);
          if (!s) { s = parseCSS(text, { href: this.base }); if (this.sheetCache.size > 500) this.sheetCache.clear(); this.sheetCache.set(text, s); }
          e._sheets = [s];
          for (const i of s.imports) { const u = resolveURL(i.url, this.base); if (u) this.fetchSheet(u, 1, i.media).then(x => { e._sheets.unshift(...x); this.invalidate(); }); }
        }
      } else if (e.tag !== 'link') continue;
      else if (!e._sheetUrl && /\bstylesheet\b/i.test(e.get('rel') || '')) missing = true;
      const media = e.get('media');
      if (e._sheets && !(media && !matchMedia(media, this.env))) out.push(...e._sheets);
    }
    if (missing) this.loadSheets(root);
    for (const s of root._adopted || []) out.push(s._sheets?.[0] ?? cssomSheet(s, this.base));
    return out;
  }

  /** Einzelne Regeln eines Stylesheets für insertRule & Co. */
  cssom(o) {
    if (o._cssom) return o._cssom;
    const text = o.type === 'sheet' ? '' : o.tag === 'style' ? o.text : '';
    if (o.tag === 'style' && o._cssText !== text) { o._cssText = text; o._sheets = [parseCSS(text, { href: this.base })]; }
    return o._cssom = splitRules(text).map(t => ({ text: t, sheet: parseCSS(t, { href: this.base }) }));
  }

  cssomChanged(o) {
    o._sheets = o.tag === 'link' ? o._sheets : null;
    if (o.tag !== 'link') cssomSheet(o, this.base);
    if (o.type === 'sheet') { this.stale.add(this.doc.root); this.restyle = true; this.invalidate(); } else { const r = rootOf(o); if (r.host) this.invalidate(r.host); else this.invalidate(); }
  }

  // ---------- Bilder ----------
  image(url) {
    let i = this.images.get(url);
    if (!i) {
      i = { img: null, state: 'loading' };
      i.promise = this.request(url, 'image').then(async r => {
        if (r.status >= 400) throw new Error('HTTP ' + r.status);
        i.clean = url.startsWith('data:') || originOf(url) === originOf(this.url) || corsAllows(this.url, r);
        i.img = await this.host.loadImage(r.body, (r.headers['content-type'] || '').split(';')[0]);
        i.state = 'done';
      }).catch(() => { i.state = 'error'; }).then(() => { if (!this.disposed) { for (const n of i.nodes || []) if (n._imgUrl === url) { n._img = i.img; n._imgState = i.state; this.fire(n, i.state === 'done' ? 'load' : 'error', {}); } this.invalidate(); } });
      this.images.set(url, i);
    }
    return i;
  }

  /** Bild eines <img> laden, auch wenn es (noch) nicht im Dokument steht. */
  useImage(el) {
    const src = el.get('src') || pickSrcset(el.get('srcset'));
    const url = src && resolveURL(src, this.base);
    if (!url) { el._img = null; el._imgUrl = null; return; }
    const i = this.image(url);
    if (i.state === 'loading') (i.nodes ??= new Set()).add(el);
    else if (el._imgUrl !== url && this.js) setTimeout(() => { if (!this.disposed && el._imgUrl === url) this.fire(el, i.state === 'done' ? 'load' : 'error', {}); }, 0);
    el._imgUrl = url; el._img = i.img; el._imgState = i.state;
  }

  resources(engine) {
    for (const [el, cs] of engine.styles) {
      if (el.tag === 'img') this.useImage(el);
      else if (el.tag === 'slot') {
        const a = assigned(el), old = el._assigned || [];
        if (a.length !== old.length || a.some((n, k) => n !== old[k])) { el._assigned = a; setTimeout(() => { if (!this.disposed) this.fire(el, 'slotchange', { bubbles: true }); }, 0); }
      } else if (el.tag === 'svg' && cs.display !== 'none') this.svg(el, cs);
      for (const bg of [cs['background-image'], cs['mask-image']]) {
        if (!bg.includes('url(')) continue;
        const v = splitTop(bg, ',')[0].trim();
        const u = /^url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/i.exec(v);
        const url = u && resolveURL(u[1] ?? u[2] ?? u[3], this.base);
        if (url) (el._bg ??= new Map()).set(v, this.image(url).img);
      }
    }
  }

  // ---------- Web-Fonts ----------
  loadFonts(engine) {
    const faces = engine.sheets.flatMap(s => s.fonts.map(f => ({ ...f, base: s.href || this.base })));
    if (!faces.length || !this.host.loadFont) return;
    const used = new Set();
    for (const cs of new Set([...engine.styles.values()].map(c => c['font-family']))) for (const f of cs.split(',')) used.add(f.trim().replace(/["']/g, '').toLowerCase());
    const byName = new Map();
    for (const f of faces) {
      const n = f['font-family'].replace(/["']/g, '').toLowerCase();
      if (used.has(n) && !this.fontJobs.has(n)) byName.set(n, [...(byName.get(n) || []), f]);
    }
    if (!byName.size) return;
    const chars = new Set([...this.doc.text].map(c => c.codePointAt(0)));
    const inRange = r => !r || r.split(',').some(p => {
      const m = /^\s*u\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(p);
      if (!m) return true;
      const a = parseInt(m[1].replace(/\?/g, '0'), 16), b = parseInt(m[2] || m[1].replace(/\?/g, 'f'), 16);
      for (const c of chars) if (c >= a && c <= b) return true;
      return false;
    });
    for (const [name, list] of byName) {
      const alias = `priel-${nextFont++}`;
      this.fontJobs.set(name, Promise.allSettled(list.filter(f => inRange(f['unicode-range'])).slice(0, 16).map(async f => {
        const srcs = [...f.src.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)(?:\s*format\(\s*["']?([\w-]+))?/g)].filter(m => !/embedded-opentype|svg/.test(m[2] || '') && !/\.(eot|svg)([?#]|$)/.test(m[1]));
        const pick = srcs.find(m => /woff2/.test(m[2] || m[1])) || srcs[0];
        const url = pick && resolveURL(pick[1], f.base);
        if (!url) throw new Error('keine Quelle');
        const r = await this.request(url, 'font');
        if (r.status >= 400 || !corsAllows(this.url, r)) throw new Error('nicht freigegeben');
        if (!this.disposed) await this.host.loadFont(this, alias, r.body, { weight: f['font-weight'], style: f['font-style'], unicodeRange: f['unicode-range'] });
      })).then(res => {
        if (this.disposed || !res.some(x => x.status === 'fulfilled')) return;
        this.fonts = new Map(this.fonts).set(name, alias);
        this.invalidate();
      }));
    }
  }

  // ---------- ES-Module ----------
  resolveModule(spec, base) {
    const map = this.importMap.imports || {};
    if (Object.hasOwn(map, spec)) return resolveURL(map[spec], this.base);
    const p = Object.keys(map).filter(k => k.endsWith('/') && spec.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    if (p) return resolveURL(map[p] + spec.slice(p.length), this.base);
    if (/^\.{0,2}\//.test(spec) || /^[a-z][a-z\d+.-]*:/i.test(spec)) return resolveURL(spec, base);
    return null;
  }

  /** Lädt ein Modul und alles, was es importiert. */
  async loadModule(url, text) {
    const seen = new Set();
    let front = [url];
    while (front.length) {
      await Promise.all(front.map(u => { seen.add(u); if (!this.moduleJobs.has(u)) this.moduleJobs.set(u, this.fetchModule(u, u === url ? text : undefined)); return this.moduleJobs.get(u); }));
      front = [...new Set(front.flatMap(u => this.moduleDeps.get(u) || []))].filter(u => !seen.has(u));
    }
  }

  async fetchModule(url, text) {
    this.modules.set(url, null);
    if (this.modules.size > 400) return;
    if (text === undefined) {
      try {
        const r = await this.request(url, 'script');
        if (r.status >= 400) throw new Error('HTTP ' + r.status);
        if (!corsAllows(this.url, r)) throw new Error('CORS');
        text = decodeText(r.body, r.headers['content-type']);
      } catch (e) { this.log('error', `Modul nicht geladen: ${url} (${e.message})`); return; }
    }
    this.modules.set(url, text.replace(/\bimport\.meta\.url\b/g, JSON.stringify(url)));
    const specs = [...text.matchAll(/(?:^|[^.\w$])(?:import|export)\s*(?:[\w$\s{},*]*?from\s*)?["']([^"'\n]+)["']/g)].map(m => this.resolveModule(m[1], url));
    this.moduleDeps.set(url, specs.filter(Boolean));
    for (const u of specs) if (u && !this.moduleJobs.has(u)) this.moduleJobs.set(u, this.fetchModule(u));
  }

  /** import() zur Laufzeit: Modul samt Abhängigkeiten laden, dann ausführen und der Seite übergeben. */
  async importModule(id, spec, base) {
    const url = this.resolveModule(spec, base.startsWith('http') ? base.replace(/ \(inline\)$/, '') : this.base);
    if (url) await this.loadModule(url);
    if (this.disposed || this.js.dead) return;
    if (!url || this.modules.get(url) == null) { this.js.call('__imported', id, null, `Modul nicht geladen: ${url || spec}`); return; }
    const r = this.js.eval(`import * as m from ${JSON.stringify(url)}; __imported(${id}, m);`, 'priel:import', { module: true });
    if (!r.ok) this.js.call('__imported', id, null, r.error.split('\n')[0]);
  }

  svg(el, cs) {
    const key = cs.color + cs.fill + cs.stroke + el.outerHTML;
    if (el._svgKey === key) return;
    el._svgKey = key;
    let s = el.outerHTML;
    // <use href="#id"> auf Symbole an anderer Stelle im Dokument
    const refs = [...s.matchAll(/<use[^>]*href="#([^"]+)"/g)].map(m => this.doc.byId(m[1])).filter(n => n && !el.contains(n));
    if (refs.length) s = s.replace(/^(<svg[^>]*>)/, `$1<defs>${refs.map(r => r.outerHTML).join('')}</defs>`);
    for (const n of SVG_CASE) s = s.replace(new RegExp(`(<\\/?|\\s)${n.toLowerCase()}(?=[\\s=>/])`, 'g'), '$1' + n);
    s = toXML(s);
    const vb = (el.get('viewbox') || '').trim().split(/[\s,]+/).map(Number);
    let attrs = ' xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
    const size = n => /^[\d.]+(px)?$/.test(el.get(n) || '');
    if (!size('width') || !size('height')) {
      s = s.replace(/^<svg([^>]*)>/, (_, a) => `<svg${a.replace(/\s(width|height)(="[^"]*")?(?=\s|$)/g, '')}>`);
      attrs += vb.length === 4 ? ` width="${vb[2]}" height="${vb[3]}"` : ' width="300" height="150"';
    }
    s = s.replace(/^<svg([^>]*)>/, (_, a) => `<svg${a.replace(/\sxmlns(:\w+)?="[^"]*"/g, '').replace(/\sstyle="[^"]*"/, '')}${attrs} style="color:${cs.color}${cs.fill ? ';fill:' + cs.fill : ''}${cs.stroke ? ';stroke:' + cs.stroke : ''}">`);
    this.host.loadImage(new TextEncoder().encode(s), 'image/svg+xml').then(img => { el._img = img; this.invalidate(); }, () => { el._imgState = 'error'; });
  }

  // ---------- Pipeline ----------
  get env() { return { width: this.viewport.width, height: this.viewport.height, dark: false }; }

  /** Ohne Knoten: nur neu zeichnen und layouten. Mit Knoten: Style des betroffenen Teilbaums neu. */
  invalidate(node = null, kind) {
    if (node) {
      if (kind !== 'state') {
        if (!connected(node)) return; // lose Teilbäume sind noch nicht zu sehen
        this.mutated = true;
      }
      if (node.type !== 'element' && node.type !== 'document') node = node.host || node.parent;
      // Attribute und Kinder können über Geschwister-Selektoren die Nachbarn betreffen.
      else if (kind !== 'self' && node.parent) node = node.parent;
      if (node?.tag === 'style') node = node.parent;
      if (node?.type === 'fragment') node = node.host;
      if (node) this.stale.add(node.type === 'document' ? this.doc.root : node);
    }
    if (this.dirty || this.disposed) return;
    this.dirty = true;
    this.host.requestFrame(() => { if (this.dirty && !this.disposed) this.update(); });
  }

  restate(a, b = new Set()) {
    if (!this.engine?.dynamic) return;
    for (const e of new Set([...a, ...b])) if (!(a.has(e) && b.has(e))) this.invalidate(e, 'state');
  }

  flush() { if (this.dirty && !this.disposed) this.update(); }

  update() {
    if (!this.doc) return;
    this.dirty = false;
    const M = this.metrics;
    let t = performance.now();
    const lap = k => { const n = performance.now(); M[k] = n - t; t = n; };
    const sheets = this.sheets(), old = this.engine, env = this.env;
    const same = old && !this.restyle && !(old.wide && this.mutated) && !old.wideState && old.fonts === this.fonts && old.env.width === env.width && old.env.height === env.height && old.sheets.length === sheets.length && old.sheets.every((x, i) => x === sheets[i]);
    const engine = this.engine = same ? old : new StyleEngine(sheets, env, this.state, this.fonts, r => this.sheets(r));
    this.restyle = false;
    engine.run(this.doc, same ? this.stale : null);
    this.stale = new Set();
    this.mutated = false;
    this.loadFonts(engine);
    this.resources(engine);
    lap('style');
    const root = this.root = buildTree(this.doc, engine);
    lap('boxes');
    const size = new Layout(this.host.measure, this.viewport).run(root);
    this.docSize = size;
    lap('layout');
    this.list = buildDisplayList(root, { viewport: { docWidth: Math.max(size.width, this.viewport.width), docHeight: size.height }, focus: this.state.focus });
    lap('paint');
    M.nodes = engine.styles.size; M.computed = engine.computed; M.rules = engine.ruleCount; M.ops = this.list.ops.length; M.updates = (M.updates || 0) + 1;
    this.selection = null;
    this.clampScroll();
    for (const f of this.frames) if (!f.element || !connected(f.element)) { f.dispose(); this.frames.delete(f); f.element._frame = null; }
    this.syncFrames();
    this.host.onUpdate('frame');
    this.observe();
  }

  syncFrames() {
    for (const el of this.engine?.styles.keys() || []) {
      if (el.tag !== 'iframe') continue;
      syncFrame(this, el, Page);
      el._frame?.resizeTo(this.rect(el));
    }
  }

  /** Größe des eigenen Rahmens (Inhaltsbereich des iframe-Elements). */
  resizeTo(r) {
    if (!r) return;
    const b = r.box, w = Math.max(1, Math.round(r.w - b.b[1] - b.b[3] - b.p[1] - b.p[3])), h = Math.max(1, Math.round(r.h - b.b[0] - b.b[2] - b.p[0] - b.p[2]));
    if (this.doc) this.resize(w, h); else this.viewport = { width: w, height: h };
  }

  /** Beobachter für Sichtbarkeit und Größe nach jedem Bild prüfen, nie mitten in einem Skript. */
  observe() {
    if (!this.watching || this._observe || !this.js) return;
    this._observe = true;
    setTimeout(() => { this._observe = false; if (!this.disposed && !this.js.dead) this.js.call('__observe'); }, 0);
  }

  draw(ctx, scale) {
    const t = performance.now();
    this.metrics.drawn = raster(ctx, this.list, { width: this.viewport.width, height: this.viewport.height, scroll: this.scroll, scale, selection: this.selection });
    this.metrics.raster = performance.now() - t;
  }

  resize(width, height) {
    if (width === this.viewport.width && height === this.viewport.height) return;
    this.viewport = { width, height };
    this.fire(null, 'resize', {});
    this.invalidate();
  }

  // ---------- Scrollen ----------
  clampScroll() {
    this.scroll.y = Math.max(0, Math.min(this.scroll.y, this.docSize.height - this.viewport.height));
    this.scroll.x = Math.max(0, Math.min(this.scroll.x, this.docSize.width - this.viewport.width));
  }

  scrollTo(y, x = this.scroll.x) {
    const { x: ox, y: oy } = this.scroll;
    this.scroll = { x, y };
    this.clampScroll();
    if (this.scroll.y === oy && this.scroll.x === ox) return;
    this.host.onUpdate('scroll');
    if (this.engine) this.syncFrames();
    this.observe();
    if (this.js && !this._scrollEvent) {
      this._scrollEvent = true;
      this.host.requestFrame(() => { this._scrollEvent = false; this.fire(this.doc, 'scroll', { bubbles: true }); });
    }
  }

  /** Eingebettete Seite an dieser Stelle, mit Koordinaten in ihr. */
  frameAt(x, y) {
    const n = this.frames.size ? this.hit(x, y) : null, f = n?._frame;
    if (!f?.doc) return null;
    const r = this.rect(n), b = r.box;
    return { page: f, x: x + this.scroll.x - r.x - b.b[3] - b.p[3], y: y + this.scroll.y - r.y - b.b[0] - b.p[0] };
  }

  wheel(x, y, dx, dy) {
    const f = this.frameAt(x, y);
    if (f) { const was = f.page.scroll.y; f.page.wheel(f.x, f.y, dx, dy); if (f.page.scroll.y !== was) return; }
    const n = hitTest(this.list, x + this.scroll.x, y + this.scroll.y, this.scroll, 'scroller');
    if (n && n._scrollMax > 0 && !(dy < 0 && n._scroll <= 0) && !(dy > 0 && n._scroll >= n._scrollMax)) {
      n._scroll = Math.max(0, Math.min(n._scrollMax, (n._scroll || 0) + dy));
      this.invalidate();
      return;
    }
    this.scrollTo(this.scroll.y + dy, this.scroll.x + dx);
  }

  toFragment(id) {
    try { id = decodeURIComponent(id); } catch { /* ungültige Kodierung: roh verwenden */ }
    this.flush();
    const el = this.doc.byId(id) || query(this.doc, `a[name="${id.replace(/["\\]/g, '')}"]`, false);
    if (el) this.scrollIntoView(el); else if (!id || id === 'top') this.scrollTo(0);
  }

  scrollIntoView(el) { const r = this.rect(el); if (r) this.scrollTo(r.y); }

  /** Rechteck in Dokumentkoordinaten oder null. */
  rect(node) {
    const b = this.root?.map.get(node);
    if (!b || b.ax === undefined) return null;
    return { x: b.ax + (b.fixed ? this.scroll.x : 0), y: b.ay + (b.fixed ? this.scroll.y : 0), w: b.w, h: b.h, box: b };
  }

  // ---------- Eingaben (Viewport-Koordinaten) ----------
  hit(x, y) { return hitTest(this.list, x + this.scroll.x, y + this.scroll.y, this.scroll); }

  fire(node, type, init = {}) {
    if (!this.js || this.js.dead) return true;
    return this.js.call('__dispatch', node ? this.ref(node) : null, type, init) !== false;
  }

  mouse(type, x, y, ev = {}) {
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, pageX: x + this.scroll.x, pageY: y + this.scroll.y, button: ev.button || 0, detail: ev.detail || 0, ctrlKey: !!ev.ctrlKey, shiftKey: !!ev.shiftKey, altKey: !!ev.altKey };
    return this.fire(this.hit(x, y) || this.doc?.root, type, init);
  }

  mouseMove(x, y, ev) {
    if (!this.doc) return 'default';
    const fr = this.frameAt(x, y);
    if (fr) return fr.page.mouseMove(fr.x, fr.y, ev);
    const n = this.hit(x, y);
    const chain = new Set();
    for (let e = n; e?.type === 'element'; e = up(e)) chain.add(e);
    if (n !== this.over) {
      const old = this.over;
      this.over = n;
      if (old) this.fire(old, 'mouseout', { bubbles: true });
      if (n) this.fire(n, 'mouseover', { bubbles: true });
      for (const e of this.state.hover) if (!chain.has(e)) this.fire(e, 'mouseleave');
      for (const e of chain) if (!this.state.hover.has(e)) this.fire(e, 'mouseenter');
      const was = this.state.hover;
      this.state.hover = chain;
      this.restate(was, chain);
    }
    if (this.drag) this.dragSelect(x, y);
    else if (this.js) this.mouse('mousemove', x, y, ev);
    if (!n) return 'default';
    const c = this.engine.styles.get(n)?.cursor || 'auto';
    if (c !== 'auto') return c;
    return this.link(n) ? 'pointer' : this.list.ops.some(o => o.op === 'text' && o.src && this.inOp(o, x, y)) ? 'text' : 'default';
  }

  inOp(o, x, y) { x += this.scroll.x; y += this.scroll.y; return x >= o.x && x < o.x + o.w && y >= o.y && y < o.y + o.h; }

  link(n) { return n?.closestUp?.(e => (e.tag === 'a' || e.tag === 'area') && e.has('href')); }

  linkURL(x, y) {
    const a = this.link(this.hit(x, y));
    return a ? resolveURL(a.get('href'), this.base) : null;
  }

  mouseDown(x, y, ev = {}) {
    if (!this.doc) return;
    const fr = this.frameAt(x, y);
    this.inFrame = fr?.page || null;
    if (fr) { this.focus(null); fr.page.mouseDown(fr.x, fr.y, ev); return; }
    const n = this.hit(x, y);
    this.down = n;
    this.state.active = new Set(this.state.hover);
    this.restate(this.state.active);
    this.mouse('pointerdown', x, y, ev);
    const ok = this.mouse('mousedown', x, y, ev);
    if (!ok || ev.button) return;
    const f = n?.closestUp(e => ['input', 'textarea', 'select', 'button', 'a'].includes(e.tag) || e.has('tabindex'));
    this.focus(f && !f.has('disabled') ? f : null);
    if (f && TEXT_INPUT(f)) { this.placeCaret(f, x, y); return; }
    const p = this.point(x, y);
    this.drag = p ? { from: p, moved: false } : null;
    if (this.selection) { this.selection = null; this.host.onUpdate('scroll'); }
  }

  mouseUp(x, y, ev = {}) {
    if (!this.doc) return;
    const fr = this.frameAt(x, y);
    if (fr) { fr.page.mouseUp(fr.x, fr.y, ev); return; }
    const was = this.state.active;
    this.state.active = new Set();
    this.restate(was);
    const moved = this.drag?.moved;
    this.drag = null;
    this.mouse('pointerup', x, y, ev);
    this.mouse('mouseup', x, y, ev);
    const n = this.hit(x, y);
    if (moved || !n || !this.down) return;
    // Klickziel ist der gemeinsame Vorfahr von Drücken und Loslassen.
    let t = n;
    const holds = a => { for (let d = this.down; d; d = up(d)) if (d === a) return true; return false; };
    while (t && !holds(t)) t = up(t);
    if (t?.type !== 'element') return;
    if (ev.button === 1) { const a = this.link(t); if (a) this.host.openTab(resolveURL(a.get('href'), this.base)); return; }
    if (ev.button) return;
    this.click(t, { clientX: x, clientY: y, ...ev });
  }

  click(n, ev = {}) {
    const box = n.closestUp(e => e.tag === 'input' && /^(checkbox|radio)$/i.test(e.get('type') || ''));
    const before = box?.checked;
    if (box && !box.has('disabled')) box.checked = box.get('type').toLowerCase() === 'radio' ? true : !before;
    const ok = this.fire(n, 'click', { bubbles: true, cancelable: true, clientX: ev.clientX || 0, clientY: ev.clientY || 0, detail: 1, ctrlKey: !!ev.ctrlKey, shiftKey: !!ev.shiftKey });
    if (!ok) { if (box) box.checked = before; return; }
    if (box) {
      if (box.checked !== before) { this.fire(box, 'input', { bubbles: true }); this.fire(box, 'change', { bubbles: true }); }
      return;
    }
    const a = this.link(n);
    if (a) {
      const href = a.get('href').trim();
      if (/^javascript:/i.test(href)) { let c = href.slice(11); try { c = decodeURIComponent(c); } catch { /* roh */ } this.js?.eval(c, 'javascript:'); return; }
      const url = resolveURL(href, this.base);
      if (!url) return;
      if (ev.ctrlKey || a.get('target') === '_blank') this.host.openTab(url); else this.navigate(url);
      return;
    }
    const s = n.closestUp(e => e.tag === 'summary');
    if (s?.parent.tag === 'details') { s.parent.has('open') ? s.parent.unset('open') : s.parent.set('open', ''); this.fire(s.parent, 'toggle', {}); return; }
    const b = n.closestUp(e => e.tag === 'button' || e.tag === 'input' || e.tag === 'select' || e.tag === 'textarea');
    if (b) {
      if (b.has('disabled')) return;
      if (b.tag === 'select') { this.openSelect(b); return; }
      const type = (b.get('type') || (b.tag === 'button' ? 'submit' : 'text')).toLowerCase();
      const form = b.closest(e => e.tag === 'form') || (b.get('form') && this.doc.byId(b.get('form')));
      if (form && (type === 'submit' || type === 'image')) this.submit(form, b);
      else if (form && type === 'reset') this.reset(form);
      return;
    }
    const l = n.closestUp(e => e.tag === 'label');
    if (l) {
      const c = l.get('for') ? this.doc.byId(l.get('for')) : [...l.elements()].find(e => ['input', 'select', 'textarea', 'button'].includes(e.tag));
      if (c && !c.contains(n)) { this.focus(c); if (!TEXT_INPUT(c)) this.click(c); }
    }
  }

  openSelect(b) {
    const r = this.rect(b);
    if (!r) return;
    const os = b.options;
    this.host.select({ options: os.map(o => ({ label: o.text.trim(), disabled: o.has('disabled'), selected: o === b.selectedOption })), rect: { x: r.x - this.scroll.x, y: r.y - this.scroll.y, w: r.w, h: r.h } }, i => {
      if (os[i] === b.selectedOption) return;
      b._selected = os[i];
      this.invalidate(b);
      this.fire(b, 'input', { bubbles: true });
      this.fire(b, 'change', { bubbles: true });
    });
  }

  focus(n) {
    const old = this.state.focus;
    if (old === n) return;
    this.state.focus = n;
    if (old) {
      if (old._changed) { old._changed = false; this.fire(old, 'change', { bubbles: true }); }
      this.fire(old, 'blur'); this.fire(old, 'focusout', { bubbles: true });
    }
    if (n) { if (TEXT_INPUT(n)) n.caret ??= n.value.length; this.fire(n, 'focus'); this.fire(n, 'focusin', { bubbles: true }); }
    this.invalidate(this.doc);
  }

  placeCaret(n, x) {
    const r = this.rect(n);
    if (!r || n.tag === 'textarea') return;
    const font = fontOf(r.box.style), v = n.get('type') === 'password' ? '•'.repeat(n.value.length) : n.value;
    n.caret = nearest(this.host.measure, font, v, x + this.scroll.x - r.x - r.box.p[3] - r.box.b[3]);
    this.invalidate();
  }

  /** Tastatur; liefert true, wenn die Seite die Taste verbraucht hat. */
  key(ev) {
    if (!this.doc) return false;
    if (this.inFrame && !this.inFrame.disposed) return this.inFrame.key(ev);
    const f = this.state.focus;
    const init = { bubbles: true, cancelable: true, key: ev.key, code: ev.code, keyCode: ev.keyCode, which: ev.keyCode, ctrlKey: !!ev.ctrlKey, shiftKey: !!ev.shiftKey, altKey: !!ev.altKey, repeat: !!ev.repeat };
    if (!this.fire(f || this.doc.body, 'keydown', init)) return true;
    if (f && TEXT_INPUT(f) && !f.has('disabled') && !f.has('readonly')) {
      const v = f.value, c = Math.min(f.caret ?? v.length, v.length);
      const move = p => { f.caret = Math.max(0, Math.min(v.length, p)); this.invalidate(); return true; };
      switch (ev.key) {
        case 'ArrowLeft': return move(c - 1);
        case 'ArrowRight': return move(c + 1);
        case 'Home': return move(0);
        case 'End': return move(v.length);
        case 'Backspace': if (c) this.edit(f, v.slice(0, c - 1) + v.slice(c), c - 1); return true;
        case 'Delete': this.edit(f, v.slice(0, c) + v.slice(c + 1), c); return true;
        case 'Enter': {
          if (f.tag === 'textarea') { this.insert('\n'); return true; }
          const form = f.closest(e => e.tag === 'form');
          if (f._changed) { f._changed = false; this.fire(f, 'change', { bubbles: true }); }
          if (form) this.submit(form, [...form.elements()].find(e => (e.tag === 'button' && (e.get('type') || 'submit') === 'submit') || (e.tag === 'input' && e.get('type') === 'submit')));
          return true;
        }
      }
      if (ev.key.length === 1 && (!ev.ctrlKey || ev.altKey)) { this.fire(f, 'keypress', init); this.insert(ev.key); return true; }
    } else if (f && (ev.key === 'Enter' || ev.key === ' ') && !ev.ctrlKey) { this.click(f); return true; }
    if (ev.key === 'Tab') {
      const all = [...this.doc.elements()].filter(e => (/^(input|select|textarea|button)$/.test(e.tag) || (e.tag === 'a' && e.has('href'))) && !e.has('disabled') && e.get('tabindex') !== '-1' && this.rect(e));
      if (!all.length) return false;
      const i = all.indexOf(f), n = all[(i + (ev.shiftKey ? -1 : 1) + all.length + (i < 0 && ev.shiftKey ? 1 : 0)) % all.length];
      this.focus(n);
      const r = this.rect(n);
      if (r.y < this.scroll.y || r.y + r.h > this.scroll.y + this.viewport.height) this.scrollTo(r.y - this.viewport.height / 3);
      return true;
    }
    const page = this.viewport.height * 0.9;
    const d = { ArrowDown: 48, ArrowUp: -48, PageDown: page, PageUp: -page, ' ': ev.shiftKey ? -page : page, Home: -1e9, End: 1e9 }[ev.key];
    if (d && !ev.ctrlKey && !ev.altKey) { this.scrollTo(this.scroll.y + d); return true; }
    return false;
  }

  keyUp(ev) { if (this.inFrame && !this.inFrame.disposed) { this.inFrame.keyUp(ev); return; } this.fire(this.state.focus || this.doc?.body, 'keyup', { bubbles: true, cancelable: true, key: ev.key, code: ev.code, keyCode: ev.keyCode, which: ev.keyCode }); }

  insert(text) {
    const f = this.state.focus;
    if (!f || !TEXT_INPUT(f) || f.has('readonly')) return;
    if (f.tag !== 'textarea') text = text.replace(/[\r\n]+/g, ' ');
    const v = f.value, c = Math.min(f.caret ?? v.length, v.length), max = parseInt(f.get('maxlength'));
    if (max >= 0) text = text.slice(0, Math.max(0, max - v.length));
    if (text) this.edit(f, v.slice(0, c) + text + v.slice(c), c + text.length);
  }

  edit(f, v, caret) {
    f._value = v; f.caret = caret; f._changed = true;
    this.invalidate(f);
    this.fire(f, 'input', { bubbles: true });
  }

  // ---------- Textauswahl ----------
  point(x, y) {
    x += this.scroll.x; y += this.scroll.y;
    let best = null, bd = Infinity;
    this.list.ops.forEach((o, i) => {
      if (o.op !== 'text' || !o.src) return;
      const dy = y < o.y ? o.y - y : y > o.y + o.h ? y - o.y - o.h : 0, dx = x < o.x ? o.x - x : x > o.x + o.w ? x - o.x - o.w : 0;
      const d = dy * 1000 + dx;
      if (d < bd) { bd = d; best = i; }
    });
    if (best === null) return null;
    const o = this.list.ops[best];
    return { op: best, at: nearest(this.host.measure, o.font, o.text, x - o.x) };
  }

  dragSelect(x, y) {
    const p = this.point(x, y), a = this.drag.from;
    if (!p || (p.op === a.op && p.at === a.at)) return;
    this.drag.moved = true;
    this.setSelection(a, p);
  }

  setSelection(a, b) {
    if (b.op < a.op || (b.op === a.op && b.at < a.at)) [a, b] = [b, a];
    const ops = this.list.ops;
    this.selection = {
      range: i => i < a.op || i > b.op || !ops[i].src ? null : [i === a.op ? a.at : 0, i === b.op ? b.at : ops[i].text.length],
      text: () => {
        let s = '', y = null;
        for (let i = a.op; i <= b.op; i++) {
          if (ops[i].op !== 'text' || !ops[i].src) continue;
          const [p, q] = this.selection.range(i);
          if (y !== null && Math.abs(ops[i].base - y) > ops[i].h * 0.6) s = s.trimEnd() + '\n';
          s += ops[i].text.slice(p, q);
          y = ops[i].base;
        }
        return s;
      },
    };
    this.host.onUpdate('scroll');
  }

  selectAll() {
    const t = this.list.ops.map((o, i) => o.op === 'text' && o.src ? i : -1).filter(i => i >= 0);
    if (t.length) this.setSelection({ op: t[0], at: 0 }, { op: t.at(-1), at: this.list.ops[t.at(-1)].text.length });
  }

  // ---------- Formulare und Navigation ----------
  formData(form, by) {
    const out = [];
    for (const e of form.elements()) {
      const name = e.get('name');
      if (!name || e.has('disabled')) continue;
      const t = (e.get('type') || '').toLowerCase();
      if (e.tag === 'select' || e.tag === 'textarea') { if (e.tag !== 'select' || e.selectedOption) out.push([name, e.value]); }
      else if (e.tag === 'input') {
        if (/^(submit|button|reset|image|file)$/.test(t)) { if (e === by && t === 'submit') out.push([name, e.value]); }
        else if (t === 'checkbox' || t === 'radio') { if (e.checked) out.push([name, e.value]); }
        else out.push([name, e.value]);
      } else if (e === by) out.push([name, e.get('value') || '']);
    }
    return out;
  }

  submit(form, by, silent = false) {
    if (!silent && !this.fire(form, 'submit', { bubbles: true, cancelable: true })) return;
    const method = (by?.get('formmethod') || form.get('method') || 'get').toLowerCase();
    if (method === 'dialog') return;
    const url = resolveURL(by?.get('formaction') || form.get('action') || this.url, this.base);
    if (!url) return;
    const data = new URLSearchParams(this.formData(form, by)).toString();
    if (method === 'post') this.navigate(url, { method: 'POST', body: data, headers: { 'content-type': 'application/x-www-form-urlencoded' } });
    else { const u = new URL(url); u.search = data; this.navigate(u.href); }
  }

  reset(form) {
    for (const e of form.elements()) { e._value = e._checked = undefined; e._selected = null; }
    this.invalidate(form);
  }

  navigate(url, opts = {}) {
    url = resolveURL(url, this.base);
    if (!url) return;
    const [a, h] = url.split('#');
    if (h !== undefined && a === this.url.split('#')[0] && !opts.method) {
      this.url = this.doc.url = url;
      this.host.setURL(url, !!opts.replace);
      this.invalidate(this.doc);
      this.toFragment(h);
      this.fire(null, 'popstate', { state: this.histState = null });
      this.fire(null, 'hashchange', {});
      return;
    }
    const scheme = url.split(':')[0];
    if (scheme === 'mailto' || scheme === 'tel') { this.log('warn', `Adressen mit ${scheme}: werden nicht geöffnet`); return; }
    if (!mayLoad(this.url, url) || scheme === 'data') { this.log('error', 'Navigation blockiert: ' + url.slice(0, 200)); return; }
    this.host.navigate(url, opts);
  }

  dispose() {
    this.disposed = true;
    for (const f of this.frames) f.dispose();
    this.parent?.frames.delete(this);
    clearTimeout(this.refreshTimer);
    this.js?.dispose();
    this.host.releaseFonts?.(this);
  }

  // ---------- Host-Funktionen für die Sandbox ----------
  id(n) { if (!n._id || this.ids.get(n._id) !== n) { n._id = this.nextId++; this.ids.set(n._id, n); } return n._id; }
  /** Verweis auf einen Knoten: beim ersten Mal mit Beschreibung, danach nur noch die Nummer. */
  ref(n) {
    if (!n) return null;
    const id = this.id(n);
    if (n._sent) return id;
    n._sent = true;
    return this.describe(n, id);
  }
  describe(n, id = this.id(n)) { return { id, t: NODE_TYPE[n.type], tag: n.host ? '#shadow' : n.tag, ns: n._ns }; }

  /** Weg eines Ereignisses durch Shadow-Bäume, mit dem Ziel aus Sicht jeder Station. */
  eventPath(target, composed) {
    const path = [], home = rootOf(target);
    let shadow = false;
    for (let n = target; n;) {
      path.push(n);
      const s = n.parent?.shadow && slotOf(n);
      if (s) { n = s; shadow = true; } else if (n.parent) n = n.parent;
      else if (n.host && (composed || n !== home)) { n = n.host; shadow = true; } else break;
    }
    if (!shadow) return [path.map(n => this.ref(n)), 0];
    const inside = (r, x) => { for (let y = rootOf(x); ; y = rootOf(y.host)) { if (y === r) return true; if (!y.host) return false; } };
    return [path.map(n => this.ref(n)), path.map(x => { let t = target; for (let r = rootOf(t); r.host && !inside(r, x); r = rootOf(t)) t = r.host; return this.ref(t); })];
  }

  /** Zurück/Vor innerhalb derselben Seite (pushState). */
  pop(url, state) {
    const old = this.url;
    this.url = this.doc.url = url;
    this.histState = state ?? null;
    this.invalidate(this.doc);
    this.fire(null, 'popstate', { state: this.histState });
    if (old.split('#')[0] === url.split('#')[0] && old !== url) { this.fire(null, 'hashchange', { oldURL: old, newURL: url }); this.toFragment(url.split('#')[1] || ''); }
  }

  hostOps() {
    const N = i => { const n = this.ids.get(i); if (!n) throw new Error('Unbekannter Knoten'); return n; };
    const doc = this.doc, ref = n => this.ref(n);
    const elems = l => l.filter(c => c.type === 'element');
    const store = area => area === 'session' ? this.session : this.host.storage(originOf(this.url));
    const urlParts = u => ({ href: u.href, origin: originOf(u.href), protocol: u.protocol, host: u.host, hostname: u.hostname, port: u.port, pathname: u.pathname, search: u.search, hash: u.hash, username: u.username, password: u.password });
    const rect = n => { this.flush(); const r = this.rect(n); return r ? [r.x - this.scroll.x, r.y - this.scroll.y, r.w, r.h] : [0, 0, 0, 0]; };

    return {
      now: () => performance.now() - this.t0,
      error: t => { this.log('error', t); },
      console: (l, t) => { this.log(l, t); },
      document: () => ref(doc),
      ref: i => this.describe(N(i)),
      parent: i => ref(N(i).parent),
      path: (i, c) => this.eventPath(N(i), c),
      attachShadow: (i, m) => { const n = N(i); if (n.shadow?.declared) { n.shadow.declared = false; n.shadow.text = ''; return ref(n.shadow); } return ref(n.attachShadow(m)); },
      shadow: i => { const s = N(i).shadow; return s && s.mode === 'open' ? ref(s) : null; },
      host: i => { const n = N(i); return [ref(n.host), n.mode]; },
      content: i => ref(N(i).content),
      assigned: i => assigned(N(i)).map(ref),
      slot: i => ref(slotOf(N(i))),
      /** [verbunden?, eigene Elemente (mit Bindestrich oder is="") im Teilbaum …] */
      customs: i => {
        const n = N(i), out = [connected(n)];
        const go = x => { if (x.type === 'element') { if (x.tag.includes('-') || x._is) out.push(ref(x)); if (x.shadow) for (const c of x.shadow.children) go(c); } for (const c of x.children) go(c); };
        go(n);
        return out;
      },
      defined: (i, is) => { const n = N(i); n._defined = true; if (is) n._is = is; this.invalidate(n, 'self'); },
      parse: (s, frag) => { const d = parseHTML(frag ? '' : s, this.url); if (frag) { d.children = []; const f = parseFragment(s, d); for (const c of [...f.children]) d.append(c); } for (const e of d.elements()) if (e.tag === 'script') e._ran = true; return ref(d); },
      setNS: (i, ns) => { N(i)._ns = ns; },
      sheet: () => { const o = { type: 'sheet', _cssom: [] }; return this.id(o); },
      rules: i => this.cssom(N(i)).map(r => r.text),
      ruleInsert: (i, t, at) => { const o = N(i), l = this.cssom(o), s = parseCSS(t, { href: this.base }); if (at > l.length) throw new Error('IndexSizeError: Regelnummer zu groß'); l.splice(at, 0, { text: t, sheet: s }); this.cssomChanged(o); return at; },
      ruleDelete: (i, at) => { const o = N(i); this.cssom(o).splice(at, 1); this.cssomChanged(o); },
      ruleReplace: (i, t) => { const o = N(i); o._cssom = splitRules(t).map(x => ({ text: x, sheet: parseCSS(x, { href: this.base }) })); this.cssomChanged(o); },
      adopt: (i, l) => { const r = N(i); r._adopted = JSON.parse(l).map(N); this.invalidate(r.host || this.doc); },
      canvas: s => { this.canvases.run(JSON.parse(s)); },
      noGL: i => { N(i)._gl = true; },
      canvasOk: i => !!this.canvases.surface(N(i)),
      getImage: (i, x, y, w, h) => this.canvases.read(N(i), x, y, w, h),
      putImage: (i, b, w, h, x, y) => { this.canvases.write(N(i), b, w, h, x, y); },
      canvasURL: (i, t, q) => this.canvases.url(N(i), t, q),
      canvasHit: (i, k, p, x, y, r) => this.canvases.hit(N(i), k, p && JSON.parse(p), x, y, r),
      textSize: (f, t) => { const m = this.host.measure.metrics(f); return [this.host.measure.width(f, t), m.asc, m.desc]; },
      watch: on => { this.watching = on; if (on) this.observe(); },
      content2: i => { this.flush(); const r = this.rect(N(i)); if (!r) return null; const { b, p } = r.box; return [r.w - b[1] - b[3] - p[1] - p[3], r.h - b[0] - b[2] - p[0] - p[2], p[3], p[0], r.w, r.h]; },
      box: i => { this.flush(); const n = N(i), r = n === doc.root ? { x: 0, y: 0, w: this.viewport.width, h: this.viewport.height } : this.rect(n); return r ? [r.x - this.scroll.x, r.y - this.scroll.y, r.w, r.h] : null; },
      raf: () => { this.host.requestFrame(() => { if (!this.disposed && !this.js.dead) this.js.call('__raf', performance.now() - this.t0); }); },
      bodyText: i => { const b = this.bodies.get(i); return b ? decodeText(b.bytes, b.type) : ''; },
      bodyBytes: i => { const b = this.bodies.get(i); return b ? b.bytes.slice().buffer : new ArrayBuffer(0); },
      bodyFree: i => { this.bodies.delete(i); },
      encode: s => new TextEncoder().encode(s).buffer,
      decode: (b, label, fatal) => new TextDecoder(label || 'utf-8', { fatal }).decode(b),
      digest: (id, alg, b) => { crypto.subtle.digest(alg, b).then(r => btoa(String.fromCharCode(...new Uint8Array(r))), e => 'x:' + e.message).then(r => { if (!this.disposed) this.js.call('__digest', id, r); }); },
      intl: (kind, loc, opt, m, args) => intl(kind, loc, opt, m, JSON.parse(args)),
      framed: () => this.depth,
      frame: i => { const f = N(i)._frame; return f ? [originOf(f.url)] : null; },
      post: (i, data, origin) => {
        const to = i === 0 ? this.parent : i === -1 ? this.top : N(i)._frame;
        if (!to || !to.js || to.disposed || (origin !== '*' && origin !== '/' && originOf(origin) !== originOf(to.url))) return;
        const from = to === this.parent || to === this.top ? to.ref(this.depth === to.depth + 1 ? this.element : this.parent?.element) : 0;
        setTimeout(() => { if (!to.disposed) to.js.call('__message', data, this.foreign && !this.url.startsWith('http') ? 'null' : originOf(this.url), from); }, 0);
      },
      children: (i, el) => (el ? elems(N(i).children) : N(i).children).map(ref),
      child: (i, k) => ref(N(i).children.at(k)),
      sibling: (i, d, el) => { const n = N(i); let k = n.index; const l = n.parent?.children; if (!l) return null; do k += d; while (l[k] && el && l[k].type !== 'element'); return ref(l[k]); },
      connected: i => connected(N(i)),
      contains: (a, b) => N(a).contains(N(b)),
      compare: (a, b) => { const x = N(a), y = N(b); if (x === y) return 0; if (x.contains(y)) return 20; if (y.contains(x)) return 10; for (const n of doc.walk()) { if (n === x) return 4; if (n === y) return 2; } return 1; },
      text: i => N(i).text,
      setText: (i, v) => { N(i).text = v; },
      innerText: i => { let s = ''; const st = this.engine?.styles; const go = n => { if (n.type === 'text') { s += n.data.replace(/\s+/g, ' '); return; } if (n.type !== 'element') return; const d = st?.get(n)?.display; if (d === 'none') return; if (n.tag === 'br') { s += '\n'; return; } const b = d && !d.startsWith('inline'); if (b && s && !s.endsWith('\n')) s += '\n'; n.children.forEach(go); if (b && s && !s.endsWith('\n')) s += '\n'; }; N(i).children.forEach(go); return s.replace(/ *\n */g, '\n').trim(); },
      insert: (p, c, r) => { N(p).insertBefore(N(c), r ? N(r) : null); },
      remove: i => { N(i).remove(); },
      clone: (i, d) => ref(N(i).clone(d)),
      create: (t, v) => {
        if (t === 1 && !/^[a-z][^\s/>]*$/.test(v)) throw new Error('InvalidCharacterError: ' + v);
        return ref(t === 1 ? new Element(v, doc) : t === 3 ? new Text(v, doc) : t === 8 ? new Comment(v, doc) : new Node('fragment', doc));
      },
      attr: (i, n) => N(i).get(n),
      attrs: i => [...N(i).attrs],
      setAttr: (i, n, v) => { const e = N(i); if (v === null) e.unset(n); else e.set(n, v); if (e.tag === 'script' && n === 'src' && connected(e)) this.addScript(e); else if (e.tag === 'img' && (n === 'src' || n === 'srcset')) this.useImage(e); else if (e.tag === 'canvas' && (n === 'width' || n === 'height')) this.canvases.resize(e); },
      script: i => { this.addScript(N(i)); },
      html: (i, outer) => outer ? N(i).outerHTML : N(i).innerHTML,
      setHtml: (i, v) => { let n = N(i); n = n.content || n; if (/^(script|style|textarea|title|noscript)$/.test(n.tag)) { n.text = n.tag === 'textarea' || n.tag === 'title' ? parseFragment(v, doc).text : v; return []; } n.text = ''; const f = parseFragment(v, doc); for (const e of f.elements()) if (e.tag === 'script') e._ran = true; const names = ids(f); n.append(f); return names; },
      adjacent: (i, p, v) => { const n = N(i), f = parseFragment(v, doc), names = ids(f); if (p === 'beforeend') n.append(f); else if (p === 'afterbegin') n.insertBefore(f, n.children[0] || null); else if (n.parent) n.parent.insertBefore(f, p === 'beforebegin' ? n : n.parent.children[n.index + 1] || null); return names; },
      query: (i, s, all) => { const r = query(N(i), s, all); return all ? r.map(ref) : ref(r); },
      matches: (i, s) => parseSelectorList(s).some(q => !q.pseudo && matches(N(i), q, this.state)),
      byId: (i, v) => { const n = N(i); if (n.byId) return ref(n.byId(v)); for (const e of n.elements()) if (e.id === v) return ref(e); return null; },
      inline: i => inlineStyle(N(i)).map(d => [d.name, d.value + (d.important ? ' !important' : '')]),
      computed: (i, p) => { this.flush(); const n = N(i), cs = this.engine?.styles.get(n); if (!cs) return ''; if ((p === 'width' || p === 'height') && cs[p] === 'auto') { const r = this.rect(n); if (r) return (p === 'width' ? r.w : r.h) + 'px'; } return computedText(cs, p); },
      rect: i => { const n = N(i); return n === doc.root ? [-this.scroll.x, -this.scroll.y, this.docSize.width, this.docSize.height] : rect(n); },
      docHeight: () => { this.flush(); return this.docSize.height; },
      scrollMax: i => N(i)._scrollMax || 0,
      scrollTop: (i, v) => { const n = N(i); if (v === null) return n._scroll || 0; n._scroll = Math.max(0, v); this.invalidate(); return v; },
      scroll: y => { this.flush(); this.scrollTo(y); },
      scrollIntoView: i => { this.flush(); this.scrollIntoView(N(i)); },
      view: () => [this.viewport.width, this.viewport.height, this.scroll.x, this.scroll.y, this.host.scale || 1],
      fromPoint: (x, y) => { this.flush(); return ref(this.hit(x, y)); },
      focus: i => { this.focus(i ? N(i) : null); },
      active: i => { const r = N(i); for (let f = this.state.focus; f;) { const t = rootOf(f); if (t === r) return ref(f); f = t.host; } return null; },
      click: i => { this.click(N(i)); },
      value: (i, v) => { const n = N(i); if (v !== null) n.value = v; return n.value; },
      checked: (i, v) => { const n = N(i); if (v !== null) n.checked = v; return n.checked; },
      selected: (i, v) => { const n = N(i), o = n.options; if (v !== null) { n._selected = o[v] || null; this.invalidate(n); } return o.indexOf(n.selectedOption); },
      image: i => { const n = N(i); return [n._img?.width || 0, n._img?.height || 0, !n.get('src') || (n._imgState && n._imgState !== 'loading') || false]; },
      submit: i => { this.submit(N(i), null, true); },
      reset: i => { this.reset(N(i)); },
      formData: i => this.formData(N(i), null),
      title: v => { if (v !== null) { let t = query(doc, 'title', false); if (!t) { t = new Element('title', doc); (doc.head || doc.root).append(t); } t.text = v; this.host.onUpdate('title'); } return doc.title; },
      ready: () => this.ready,
      currentScript: () => ref(this.currentScript),
      cookie: v => { if (v !== null) { const [p, ...o] = v.split(';'); const k = p.indexOf('='); const gone = o.some(x => /^\s*max-age=(0|-)/i.test(x) || (/^\s*expires=/i.test(x) && Date.parse(x.split('=')[1]) < Date.now())); const name = p.slice(0, k).trim(); if (o.some(x => /^\s*httponly\s*$/i.test(x))) return [...this.cookies].map(([a, x]) => a + '=' + x).join('; '); this.host.setCookie?.(this.url, v); if (gone) this.cookies.delete(name); else this.cookies.set(name, p.slice(k + 1).trim()); } return [...this.cookies].map(([k, x]) => k + '=' + x).join('; '); },
      location: () => this.url,
      resolve: u => resolveURL(u, this.base) ?? u,
      url: (u, b) => { try { return urlParts(b === null ? new URL(u) : new URL(u, b)); } catch { return null; } },
      urlSet: (u, k, v) => { try { const x = new URL(u); if (k === 'href') return urlParts(new URL(v)); if (k === 'origin') return null; x[k] = v; return urlParts(x); } catch { return null; } },
      navigate: (u, replace) => { const url = u ?? this.url; setTimeout(() => { if (!this.disposed) u === null ? this.host.navigate(url, { replace: true }) : this.navigate(url, { replace }); }, 0); },
      histState: () => JSON.stringify(this.histState),
      pushState: (u, replace, st) => { this.histState = st === null ? null : JSON.parse(st); const n = u === null ? this.url : resolveURL(u, this.base); if (!n || originOf(n) !== originOf(this.url)) throw new Error('SecurityError: fremder Ursprung'); this.url = doc.url = n; this.host.setURL(n, replace, this.histState); },
      go: n => { setTimeout(() => this.host.go(n), 0); },
      open: u => { const x = resolveURL(u, this.base); if (x && mayLoad(this.url, x)) this.log('warn', 'Pop-up blockiert: ' + x); },
      dialog: (k, t) => { this.log('info', `${k}(): ${t}`); this.host.dialog(k, t); },
      timer: (i, ms, rep) => { this.js.setTimer(i, ms, rep); },
      clearTimer: i => { this.js.clearTimer(i); },
      fetch: (id, u, init) => { this.scriptFetch(id, u, JSON.parse(init)); },
      storage: (area, op, k, v) => {
        const m = store(area);
        if (op === 'get') return m.get(k) ?? null;
        if (op === 'keys') return [...m.keys()];
        if (op === 'set') { let n = k.length + v.length; for (const [a, b] of m) n += a.length + b.length; if (n > 5e6) throw new Error('QuotaExceededError'); m.set(k, v); } else if (op === 'del') m.delete(k); else m.clear();
        if (area === 'local') this.host.storageChanged?.();
      },
      media: q => matchMedia(q, this.env),
      supports: c => parseDeclarations(c.replace(/^\(|\)$/g, '')).length > 0,
      selection: () => this.selection?.text() || '',
      random: n => [...crypto.getRandomValues(new Uint8Array(Math.min(n, 65536)))],
      uuid: () => crypto.randomUUID(),
      b64: b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); },
      unb64: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer,
      import: (id, spec, base) => { this.importModule(id, spec, this.js.bases[base] || this.base); },
      ua: () => this.host.userAgent || 'Priel/0.1',
      lang: () => 'de-DE',
    };
  }

  /** Per DOM eingefügte Skripte laufen genau einmal, asynchron. */
  addScript(s) {
    if (s._ran || !connected(s) || !JS_TYPES.test((s.get('type') || '').trim()) || (!s.get('src') && !s.text)) return;
    s._ran = true;
    if (!s.get('src') && s.get('type') !== 'module') { this.js.eval(s.text, 'inline (dynamisch)'); return; }
    this.runScript(s);
  }

  async preflight(url, init) {
    const names = Object.keys(init.headers).map(h => h.toLowerCase()).sort();
    const r = await this.request(url, 'fetch', { method: 'OPTIONS', headers: { 'access-control-request-method': init.method, ...(names.length ? { 'access-control-request-headers': names.join(',') } : {}) } });
    const list = k => (r.headers['access-control-allow-' + k] || '').toLowerCase().split(',').map(x => x.trim());
    const m = list('methods'), h = list('headers');
    if (r.status < 200 || r.status > 299 || r.url !== url || !corsAllows(this.url, r)
      || !(/^(GET|HEAD|POST)$/.test(init.method) || m.includes('*') || m.includes(init.method.toLowerCase()))
      || !names.every(n => h.includes(n) || (h.includes('*') && n !== 'authorization') || /^(accept|accept-language|content-language)$/.test(n))) throw new Error('CORS: Preflight abgelehnt');
  }

  async scriptFetch(id, u, init) {
    let out;
    try {
      const url = resolveURL(u, this.base);
      if (!url) throw new Error('Ungültige URL');
      const same = originOf(url) === originOf(this.url);
      const type = init.headers['content-type'] || '';
      const simple = /^(GET|HEAD|POST)$/.test(init.method) && Object.keys(init.headers).every(h => /^(accept|accept-language|content-language|content-type)$/.test(h)) && (!type || /^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)/.test(type));
      if (!same && !simple) await this.preflight(url, init);
      const r = await this.request(url, 'fetch', init);
      if (!corsAllows(this.url, r)) throw new Error('CORS: Antwort nicht für ' + originOf(this.url) + ' freigegeben');
      if (same) await this.readCookies();
      out = { status: r.status, statusText: r.statusText, headers: r.headers, url: r.url, size: r.body.length };
      this.bodies.set(id, { bytes: r.body, type: r.headers['content-type'] });
    } catch (e) {
      this.log('error', `fetch ${u}: ${e.message}`);
      out = { error: e.message };
    }
    if (!this.disposed) this.js.call('__fetched', id, out);
  }

  /** Funktionen, die diese Seite braucht und die Engine nicht hat. */
  missing() {
    const out = new Set();
    let scripts = 0;
    for (const e of this.doc?.elements() || []) {
      const w = parseFloat(e.get('width')), big = !(w < 60) && !e.has('hidden');
      if (e.tag === 'video') out.add('Video');
      else if (e._gl) out.add('3D-Grafik (WebGL)');
      else if (e.tag === 'iframe' && big && e._frame?.missing().includes('Video')) out.add('Video');
      else if (e.tag === 'script') scripts++;
    }
    const seen = this.list.ops.reduce((n, o) => n + (o.op === 'text' ? o.text.length : o.op === 'image' ? 50 : 0), 0);
    // Leere Seite oder kaum Inhalt nach einem Skriptfehler: die Seite wird von JavaScript aufgebaut.
    if (scripts && (seen < 5 || (seen < 60 && this.console.some(c => c.level === 'error')))) out.add('JavaScript-Funktionen, die Priel noch fehlen');
    return [...out];
  }

  // ---------- Entwicklerwerkzeuge ----------
  repl(code) {
    this.log('input', code);
    if (!this.js) { this.log('error', 'JavaScript-Engine noch nicht bereit'); return; }
    const r = this.js.eval(`__repl(${JSON.stringify(code)})`, 'priel:konsole');
    if (r.ok) this.log('result', r.value);
    this.invalidate();
  }

  rulesFor(el) {
    return this.engine ? this.engine.match(el).reverse().map(m => ({ selector: m.sel.text, source: m.ua ? 'Browser' : (m.rule.sheet.href || '').split('/').pop() || 'inline', decls: m.rule.decls })) : [];
  }
}

let nextFont = 1, pageNo = 0;

/** CSS-Text in einzelne Regeln der obersten Ebene zerlegen. */
function splitRules(text) {
  const out = [];
  let d = 0, start = 0, q = null;
  text = text.replace(/\/\*[^]*?\*\//g, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '{') d++;
    else if ((c === '}' && --d <= 0) || (c === ';' && !d)) { d = 0; const r = text.slice(start, i + 1).trim(); if (r.length > 1) out.push(r); start = i + 1; }
  }
  return out;
}

/** Aus einzeln geänderten Regeln wieder ein Stylesheet machen. */
function cssomSheet(o, href) {
  const s = { rules: [], imports: [], fonts: [], keyframes: new Map(), origin: 'author', href };
  for (const { sheet } of o._cssom) { s.rules.push(...sheet.rules); s.fonts.push(...sheet.fonts); for (const [k, v] of sheet.keyframes) s.keyframes.set(k, v); }
  o._sheets = [s];
  return s;
}

// Sprachabhängige Formate kommen vom Host; Formatierer werden wiederverwendet.
const INTL = { DateTimeFormat: ['format', 'formatToParts', 'formatRange', 'resolvedOptions'], NumberFormat: ['format', 'formatToParts', 'resolvedOptions'], PluralRules: ['select', 'resolvedOptions'], Collator: ['compare', 'resolvedOptions'], RelativeTimeFormat: ['format', 'formatToParts', 'resolvedOptions'], ListFormat: ['format', 'formatToParts', 'resolvedOptions'], DisplayNames: ['of', 'resolvedOptions'], Segmenter: ['segment', 'resolvedOptions'] };
const formats = new Map();
function intl(kind, loc, opt, m, args) {
  if (kind === 'canonical') return JSON.stringify(Intl.getCanonicalLocales(JSON.parse(loc) ?? undefined));
  if (kind === 'supported') return JSON.stringify(Intl.supportedValuesOf(m));
  if (!Object.hasOwn(INTL, kind)) throw new Error('Intl.' + kind + ' fehlt');
  const key = kind + loc + opt;
  let f = formats.get(key);
  if (!f) {
    const l = JSON.parse(loc);
    f = new Intl[kind](l === null ? 'de-DE' : l, JSON.parse(opt) ?? undefined);
    if (formats.size > 300) formats.clear();
    formats.set(key, f);
  }
  if (!m) return '';
  if (!INTL[kind].includes(m)) throw new Error('Intl: ' + m);
  const r = kind === 'DateTimeFormat' && m !== 'resolvedOptions' ? f[m](...args.map(a => a === null ? Date.now() : a)) : f[m](...args);
  return JSON.stringify(m === 'segment' ? [...r] : r) ?? 'null';
}
const ids = root => [...root.elements()].map(e => e.id).filter(i => /^[A-Za-z_$][\w$]*$/.test(i));

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function pickSrcset(s) {
  return s ? s.split(/,\s+/)[0].trim().split(/\s+/)[0] : null;
}

/** Zeichenposition, die dem x-Abstand am nächsten liegt. */
function nearest(measure, font, text, x) {
  let lo = 0, hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((measure.width(font, text.slice(0, mid)) + measure.width(font, text.slice(0, mid + 1))) / 2 < x) lo = mid + 1; else hi = mid;
  }
  return lo;
}
