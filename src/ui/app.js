// Oberfläche: Arbeitsbereiche, Tab-Inseln, Adresszeile, Eingaben an die Engine.
import { $, el, icon, favicon, hostOf, menu, ask } from './lib.js';
import { store, info, loadStore, save, flush, applySettings, visit, bookmarkOf, localStorageOf, searchURL } from './store.js';
import { initSettings, draw as drawSettings, redrawIf, permName, unlock } from './settings.js';
import { paintWallpaper } from './wallpaper.js';
import { DevTools } from './devtools.js';
import { Page } from '../engine/page.js';

const START = 'priel://start/';
const SETTINGS = 'priel://settings/';
const COLORS = ['#4f22ff', '#f29a3c', '#4fd9cc', '#ea5a62', '#7fb8ff', '#d9ce4f'];
const SPACES = [{ name: 'Privat', icon: 'star4' }, { name: 'Arbeit', icon: 'clover' }];

const canvas = $('#page'), ctx = canvas.getContext('2d', { alpha: false }), view = $('#view');
const tabs = [], islands = new Map();
let space = 0, active = null, nextId = 1, zoom = 1;
const lastActive = [null, null], closed = [];

// ---------- Dienste, die die Engine vom Host braucht ----------
const mctx = document.createElement('canvas').getContext('2d');
const widths = new Map(), metrics = new Map();
const measure = {
  width(font, text) {
    let m = widths.get(font);
    if (!m) widths.set(font, m = new Map());
    let w = m.get(text);
    if (w === undefined) {
      if (mctx.font !== font) mctx.font = font;
      w = mctx.measureText(text).width;
      if (m.size > 20000) m.clear();
      m.set(text, w);
    }
    return w;
  },
  metrics(font) {
    let m = metrics.get(font);
    if (!m) { mctx.font = font; const t = mctx.measureText('Hg'); metrics.set(font, m = { asc: t.fontBoundingBoxAscent, desc: t.fontBoundingBoxDescent }); }
    return m;
  },
};

async function loadImage(bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const img = new Image();
  img.src = url;
  try { await img.decode(); } finally { URL.revokeObjectURL(url); }
  if (!img.width) throw new Error('Bild ohne Größe');
  return img;
}

const fontsOf = new Map();
async function loadFont(page, family, bytes, { weight, style, unicodeRange }) {
  const f = new FontFace(family, bytes, Object.fromEntries(Object.entries({ weight, style, unicodeRange }).filter(e => e[1])));
  await f.load();
  document.fonts.add(f);
  fontsOf.set(page, [...(fontsOf.get(page) || []), f]);
}
const releaseFonts = page => { for (const f of fontsOf.get(page) || []) document.fonts.delete(f); fontsOf.delete(page); };

const nativeFetch = async r => {
  const res = await native.fetch(r);
  if (res.error) throw new Error(res.error);
  return res;
};

// ---------- Tabs ----------
const isStart = u => u.startsWith('priel://start');
const isSettings = u => u.startsWith('priel://settings');
const isUI = u => isStart(u) || isSettings(u);
const isWeb = u => /^https?:/.test(u);
const normal = info.kind === 'normal';
const originKey = u => { try { return new URL(u).origin; } catch { return u; } };
const pageOf = t => (t.engine === 'priel' && !isUI(t.url) ? t.page : null);

function engineFor(url, current) {
  if (/^(priel|file):/.test(url)) return 'priel';
  if (!normal || !store.settings.labs) return 'chromium';
  const h = hostOf(url);
  for (const k in store.settings.hosts) if (h === k || h.endsWith('.' + k)) return store.settings.hosts[k];
  return 'chromium';
}

export function openTab(url = START, { island, after, focus = true, ws = space, lazy, title = '' } = {}) {
  if (!island) {
    island = nextId++;
    islands.set(island, { color: COLORS[islands.size % COLORS.length], folded: false });
  }
  const t = { id: nextId++, ws, island, url, title, engine: 'priel', hist: [], hi: -1, sessions: new Map(), loading: false };
  const at = after ? tabs.indexOf(after) + 1 : tabs.length;
  tabs.splice(at, 0, t);
  if (lazy) { t.lazy = true; t.icon = store.icons[originKey(url)]; } else go(t, url);
  if (focus) select(t); else drawTabs();
  return t;
}

/** Aus einer Seite heraus geöffnete Tabs landen in derselben Insel. */
const openFrom = (t, url, focus = false) => url && openTab(url, { island: t.island, after: tabs.findLast(x => x.island === t.island), focus, ws: t.ws });

function closeTab(t) {
  const i = tabs.indexOf(t);
  if (i < 0) return;
  tabs.splice(i, 1);
  if (!isUI(t.url) && normal) closed.push({ url: t.url, ws: t.ws });
  t.page?.dispose(); t.pending?.dispose();
  t.web?.remove();
  if (t.ask) answer(t, null);
  if (!tabs.some(x => x.island === t.island)) islands.delete(t.island);
  const same = tabs.filter(x => x.ws === t.ws);
  if (lastActive[t.ws] === t) lastActive[t.ws] = null;
  if (!same.length) { openTab(START, { ws: t.ws, focus: t.ws === space }); return; }
  if (t === active) select(tabs.slice(i).find(x => x.ws === t.ws) || same.at(-1)); else drawTabs();
}

function select(t) {
  active = t;
  space = t.ws;
  lastActive[space] = t;
  islands.get(t.island).folded = false;
  $('#hint').textContent = '';
  closeFind();
  if (t.lazy) { t.lazy = false; go(t, t.url); }
  refresh();
  if (t.wid) native.activeTab(t.wid);
  (pageOf(t) ? canvas : isStart(t.url) ? $('#q') : t.web)?.focus();
}

function setSpace(i) {
  space = i;
  select(lastActive[i] || tabs.find(t => t.ws === i) || openTab(START, { ws: i }));
}

// ---------- Navigation ----------
const isOnion = u => /^https?:/.test(u) && hostOf(u).replace(/:\d+$/, '').endsWith('.onion');
function toURL(input) {
  const s = input.trim();
  if (/^(https?|priel|file|chrome-extension):/i.test(s)) { try { return new URL(s).href; } catch { return searchURL(s); } }
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/.test(s)) return 'http://' + s;
  // .onion verschlüsselt Tor bis zum Server, viele dieser Seiten haben deshalb kein HTTPS.
  if (!/\s/.test(s) && /^[^/?#]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(s)) { try { const u = new URL('https://' + s); return isOnion(u.href) ? 'http:' + u.href.slice(6) : u.href; } catch { /* als Suche behandeln */ } }
  return searchURL(s);
}

function push(t, url, replace, same) {
  if (replace && t.hi >= 0) { t.hist[t.hi].url = url; return; }
  if (t.hist[t.hi]?.url === url && !same) return;
  t.hist.length = t.hi + 1;
  t.hist.push({ url, scroll: 0 });
  t.hi++;
}

function go(t, url, { replace = false, history = false, method, body, headers, engine } = {}) {
  if (t.page && t.hist[t.hi] && pageOf(t)) t.hist[t.hi].scroll = t.page.scroll.y;
  if (!history) push(t, url, replace);
  t.url = url;
  t.icon = store.icons[originKey(url)];
  t.fail = null; t.blocked = 0; t.hosts = []; t.lazy = false;
  t.pending?.dispose(); t.pending = null;
  if (isUI(url)) {
    t.page?.dispose(); t.page = null;
    t.web?.remove(); t.web = null; t.wid = null;
    t.engine = 'priel'; t.title = isStart(url) ? 'Startseite' : 'Einstellungen'; t.loading = false;
    if (isSettings(url)) drawSettings(url.slice(SETTINGS.length) || 'general');
    if (t === active) refresh(); else drawTabs();
    return;
  }
  t.title = t.title && !['Startseite', 'Einstellungen'].includes(t.title) ? t.title : hostOf(url) || url;
  t.engine = engine || engineFor(url);
  t.loading = true; t.missing = null;
  // Außerhalb von Tor gibt es .onion nicht. Schon die Suche danach würde dem DNS-Anbieter die Adresse verraten.
  if (isOnion(url) && info.kind !== 'tor') { t.page?.dispose(); t.page = null; t.web?.remove(); t.web = null; t.wid = null; t.engine = 'chromium'; t.fail = { url, code: 'ONION' }; t.title = 'Nur über Tor'; t.loading = false; if (t === active) refresh(); else drawTabs(); return; }
  if (t.engine === 'chromium') loadChromium(t, url); else loadPriel(t, url, { method, body, headers }, history ? t.hist[t.hi].scroll : 0);
  if (t === active) refresh(); else drawTabs();
}

function step(t, d) {
  const i = t.hi + d;
  if (i < 0 || i >= t.hist.length) return;
  if (pageOf(t)) t.hist[t.hi].scroll = t.page.scroll.y;
  t.hi = i;
  const h = t.hist[i];
  // Einträge aus pushState gehören zur laufenden Seite: nur melden, nicht neu laden.
  if (pageOf(t) && h.page && h.page === t.page.uid && !t.pending) { t.url = h.url; t.page.pop(h.url, h.state); if (h.scroll) t.page.scrollTo(h.scroll); refresh(); return; }
  // Innerhalb desselben Chromium-Tabs dessen eigenen Verlauf nutzen: Scrollposition und Formulare bleiben erhalten.
  if (t.web && h.gen === t.web.gen && h.wi !== undefined && !t.fail) { t.silent = h.url; t.url = h.url; t.web.goToIndex(h.wi); refresh(); return; }
  go(t, h.url, { history: true });
}

const reload = (t, hard) => { if (t.web && !t.fail) { hard ? t.web.reloadIgnoringCache() : t.web.reload(); } else go(t, t.url, { history: true, engine: isUI(t.url) ? undefined : t.engine }); };

function loadPriel(t, url, req, scroll) {
  t.web?.remove(); t.web = null; t.wid = null;
  const page = t.pending = new Page({
    measure, loadImage, loadFont, releaseFonts, cookies: native.cookiesGet, setCookie: native.cookiesSet, fetch: nativeFetch, userAgent: navigator.userAgent.replace(/\s(Electron|Priel|priel-browser)\/\S+/g, '') + ' Priel/0.1',
    createCanvas: (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }),
    get scale() { return devicePixelRatio * zoom; },
    requestFrame: f => requestAnimationFrame(f),
    storage: localStorageOf, storageChanged: save,
    navigate: (u, o) => go(t, u, o),
    openTab: u => openFrom(t, u),
    go: n => step(t, n),
    setURL: (u, rep, state = null) => { if (t.page === page && t.hist[t.hi] && !t.hist[t.hi].page) Object.assign(t.hist[t.hi], { page: page.uid, state: null }); push(t, u, rep, true); Object.assign(t.hist[t.hi], { page: page.uid, state }); t.url = u; if (t === active) refresh(); },
    dialog: (kind, text) => { if (t === active && kind === 'alert') ask({ title: hostOf(t.url) || 'Seite', text, ok: 'OK', cancel: null }); },
    select: ({ options, rect }, done) => {
      if (t !== active) return;
      const r = view.getBoundingClientRect();
      menu(r.left + rect.x * zoom, r.top + (rect.y + rect.h) * zoom + 2, options.map((o, i) => ({ label: o.label || ' ', hint: o.selected ? '✓' : '', disabled: o.disabled, run: () => done(i) })), rect.w * zoom);
    },
    onUpdate: what => {
      if (page.disposed) return;
      if (what === 'frame' && t.pending === page) { // erstes Bild fertig: alte Seite ablösen
        t.page?.dispose();
        t.page = page; t.pending = null;
        if (t === active) refresh();
      }
      if (what === 'title') { t.title = page.title || t.title; drawTabs(); if (t === active) showAddress(); }
      if (t !== active) return;
      if (what === 'frame' || what === 'scroll') draw();
      dev.update(what);
    },
  });
  const key = originKey(url);
  if (!t.sessions.has(key)) t.sessions.set(key, new Map());
  page.session = t.sessions.get(key);
  page.viewport = viewSize();
  const live = () => !page.disposed && (t.page === page || t.pending === page);

  page.load(url, req).then(() => {
    if (!live()) return;
    t.loading = false;
    if (scroll) page.scrollTo(scroll);
    visit(t.url, t.title);
    fetchIcon(t, page);
    t.missing = page.missing();
    if (t === active) refresh(); else drawTabs();
  }, e => {
    if (!live()) return;
    t.loading = false;
    if (!/ERR_/.test(e.message)) console.warn('Laden fehlgeschlagen:', e.stack);
    page.load(url, { html: errorPage(url, e.message) }).then(() => { if (t === active) refresh(); });
  });
  // Nach dem Dokument steht die endgültige Adresse (Umleitungen) fest.
  const settle = setInterval(() => {
    if (page.disposed || page.ready !== 'loading') clearInterval(settle);
    if (live() && page.doc && page.url !== t.url) { push(t, page.url, true); t.url = page.url; if (t === active) refresh(); }
  }, 50);
}

const NET_ERRORS = { ERR_NAME_NOT_RESOLVED: 'Diese Adresse wurde nicht gefunden. Stimmt die Schreibweise?', ERR_INTERNET_DISCONNECTED: 'Es besteht keine Internetverbindung.', ERR_CONNECTION_REFUSED: 'Der Server nimmt keine Verbindung an.', ERR_CERT: 'Das Zertifikat der Seite ist ungültig. Die Verbindung wurde abgebrochen.', ERR_CONNECTION_TIMED_OUT: 'Der Server antwortet nicht.' };
function errorPage(url, msg) {
  const e = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const k = Object.keys(NET_ERRORS).find(x => msg.includes(x));
  return `<title>Seite nicht geladen</title><style>body{font-family:system-ui;margin:0;background:#f4f4f8;color:#1b1d2b}main{max-width:560px;margin:110px auto;padding:0 24px}h1{font-size:26px}p{line-height:1.5}code{color:#666a85;word-break:break-all;font-size:13px}a{color:#4f22ff}</style><main><h1>Seite nicht geladen</h1><p>${e(k ? NET_ERRORS[k] : msg)}</p><p><code>${e(url)}${k ? '<br>' + e(msg) : ''}</code></p>${/^https?:/.test(url) ? `<p><a href="${e(url).replace(/"/g, '&quot;')}">Erneut versuchen</a></p>` : ''}</main>`;
}

async function fetchIcon(t, page) {
  if (!/^https?:/.test(page.url) || t.icon) return;
  const link = [...page.doc.elements()].find(e => e.tag === 'link' && /\bicon\b/i.test(e.get('rel') || '') && e.get('href'));
  try {
    const r = await nativeFetch({ url: new URL(link ? link.get('href') : '/favicon.ico', page.base).href, page: page.url, credentials: 'omit' });
    if (r.status !== 200) return;
    const type = (r.headers['content-type'] || '').split(';')[0];
    if (!/^image\//.test(type)) return;
    setIcon(t, page.url, await loadImage(r.body, type));
  } catch { /* ohne Favicon bleibt der Buchstabe */ }
}

function setIcon(t, url, img) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  c.getContext('2d').drawImage(img, 0, 0, 64, 64);
  store.icons[originKey(url)] = c.toDataURL();
  if (originKey(t.url) === originKey(url)) t.icon = store.icons[originKey(url)]; // der Tab kann inzwischen woanders sein
  save();
  refresh();
}

// ---------- Chromium-Modus ----------
let gen = 0;
let torOn = false; // nur im Tor-Fenster von Bedeutung
const early = new Map(); // Warnungen, die eintreffen, bevor ein neuer Tab seine ID kennt
function loadChromium(t, url) {
  t.page?.dispose(); t.page = null;
  t.silent = url;
  if (t.web) { t.web.loadURL(url).catch(() => {}); return; }
  const w = t.web = document.createElement('webview');
  w.gen = ++gen;
  w.setAttribute('partition', info.web);
  w.setAttribute('allowpopups', '');
  w.src = url;
  const live = () => t.web === w;
  const show = () => { if (t === active) refresh(); else drawTabs(); };
  let queue = Promise.resolve();
  const nav = e => {
    if (e.isMainFrame === false || !live() || !/^(https?|chrome-extension):/.test(e.url)) return;
    const silent = t.silent;
    t.silent = null;
    if (e.type === 'did-navigate') { t.fail = null; if (t.ask) { t.ask = null; } }
    // Eigener Verlauf und der von Chromium werden über den Index abgeglichen (history.back, replaceState, …).
    queue = queue.then(async () => {
      const id = await attached(), x = id && await native.navIndex(id);
      if (!live() || !x) return;
      const cur = t.hist[t.hi];
      for (let k = t.hist.length - 1; k > t.hi; k--) if (t.hist[k].gen === w.gen && t.hist[k].wi >= x.n) t.hist.splice(k, 1);
      const known = t.hist.findIndex(h => h.gen === w.gen && h.wi === x.i);
      if (known >= 0) { t.hi = known; t.hist[known].url = e.url; }
      else if (silent || !cur) { if (!cur) push(t, e.url); Object.assign(t.hist[t.hi], { url: e.url, gen: w.gen, wi: x.i }); }
      else { t.hist.length = t.hi + 1; t.hist.push({ url: e.url, scroll: 0, gen: w.gen, wi: x.i }); t.hi++; }
      t.url = e.url;
      t.icon = store.icons[originKey(e.url)];
      visit(e.url, e.type === 'did-navigate' ? '' : t.title);
      show();
    });
  };
  const on = (name, f) => w.addEventListener(name, e => { if (live()) f(e); });
  /** Electron nennt die ID erst kurz nach dem Anhängen. */
  const attached = async () => {
    for (let i = 0; i < 100 && live() && !t.wid; i++) { try { t.wid = w.getWebContentsId(); if (t === active) native.activeTab(t.wid); const e = early.get(t.wid); if (e) { early.delete(t.wid); warned(t.wid, ...e); } } catch { await new Promise(r => setTimeout(r, 20)); } }
    return live() ? t.wid : null;
  };
  on('did-attach', attached);
  w.addEventListener('did-navigate', nav);
  w.addEventListener('did-navigate-in-page', nav);
  on('did-start-navigation', e => { if (e.isMainFrame && !e.isSameDocument) { t.blocked = 0; t.hosts = []; } });
  on('did-start-loading', () => { t.loading = true; show(); });
  on('did-stop-loading', () => { t.loading = false; t.silent = null; if (zoom !== 1) w.setZoomFactor(zoom); show(); });
  on('page-title-updated', e => { t.title = e.title; visit(t.url, e.title); drawTabs(); if (t === active) showAddress(); });
  on('did-fail-load', e => {
    if (!e.isMainFrame || e.errorCode === -3 || t.fail?.malware) return;
    const u = e.validatedURL || t.url;
    if (info.kind === 'tor' && isWeb(u)) { // Der erste Weg durch das Tor-Netzwerk dauert oft länger, als Chromium wartet
      if (t.again?.url !== u) t.again = { url: u, n: 0 };
      if (torOn && t.again.n < 2 && /TIMED_OUT|SOCKS|EMPTY_RESPONSE|CONNECTION_(RESET|CLOSED)/.test(e.errorDescription)) { t.again.n++; return go(t, u, { history: true }); }
      t.again = null;
    }
    t.fail = { url: e.validatedURL || t.url, code: e.errorDescription };
    if (isWeb(t.fail.url)) { t.url = t.fail.url; if (t.hist[t.hi]) t.hist[t.hi].url = t.url; }
    t.title = 'Seite nicht geladen'; t.loading = false;
    show();
  });
  on('render-process-gone', () => { t.fail = { url: t.url, code: 'CRASH' }; t.loading = false; show(); });
  on('update-target-url', e => { if (t === active) $('#hint').textContent = e.url; });
  on('found-in-page', e => { if (t === active) $('#find span').textContent = `${e.result.activeMatchOrdinal} / ${e.result.matches}`; });
  on('page-favicon-updated', async e => {
    const from = t.url;
    try { const r = await nativeFetch({ url: e.favicons[0], page: from, credentials: 'omit' }); setIcon(t, from, await loadImage(r.body, (r.headers?.['content-type'] || 'image/x-icon').split(';')[0])); } catch { /* Buchstabe */ }
  });
  $('#views').append(w);
}

/** Fehler- und Warnseiten zeichnet die Oberfläche selbst: Websites können sie weder nachahmen noch lesen. */
function drawFail(t) {
  const f = t.fail, box = $('#fail');
  box.hidden = !f;
  if (!f) return;
  const b = (text, run, cls = '') => el('button.btn' + cls, { onclick: run }, text), h = hostOf(f.url);
  const onion = isOnion(f.url), plain = f.url.startsWith('https:') && !onion && !f.malware && !['CRASH', 'ERR_NAME_NOT_RESOLVED', 'ERR_INTERNET_DISCONNECTED', 'ERR_PROXY_CONNECTION_FAILED', 'ERR_SOCKS_CONNECTION_FAILED'].includes(f.code) && store.settings.shields.https;
  const retry = b('Erneut versuchen', () => go(t, f.url, { history: true }), '.main');
  const [title, text] = f.phishing ? ['Diese Website ist vermutlich eine Fälschung', `${h} steht auf einer Liste von Betrugsseiten, die Passwörter oder Zahlungsdaten stehlen. Priel hat die Seite nicht geladen.`]
    : f.malware ? ['Diese Website verbreitet Schadsoftware', `${h} steht auf einer Liste bekannter Verteiler von Schadsoftware. Priel hat die Seite nicht geladen.`]
    : onion && info.kind !== 'tor' ? ['Diese Seite gibt es nur im Tor-Netzwerk', '.onion-Adressen funktionieren nur in einem Tor-Fenster. Priel hat nichts gesendet.']
    : onion && /SSL/.test(f.code) ? ['Die .onion-Seite lehnt die Verbindung ab', 'Tor hat den Server erreicht, aber er bricht den verschlüsselten Aufbau ab. Das liegt an der Website. Versuche es später noch einmal oder öffne ihre normale Adresse in diesem Tor-Fenster.']
    : onion && torOn && /SOCKS|PROXY|TIMED_OUT/.test(f.code) ? ['Die .onion-Seite ist nicht erreichbar', 'Tor ist verbunden, findet den Server aber nicht. Er ist offline, oder die Adresse hat einen Tippfehler.']
    : f.code === 'CRASH' ? ['Diese Seite ist abgestürzt', 'Lade sie neu, um weiterzumachen.']
      : /PROXY|SOCKS/.test(f.code) ? [info.kind === 'tor' ? 'Tor ist noch nicht verbunden' : 'Das VPN ist nicht verbunden', info.kind === 'tor' ? 'Sobald die Verbindung steht, kannst du die Seite laden. Bis dahin sendet dieses Fenster nichts.' : 'Priel blockiert den Datenverkehr, bis das VPN wieder verbunden ist.']
        : ['Seite nicht geladen', NET_ERRORS[Object.keys(NET_ERRORS).find(k => f.code.includes(k))] || 'Die Verbindung zur Website ist fehlgeschlagen.'];
  box.replaceChildren(el('div', {}, icon('warn'), el('h1', {}, title), el('p', {}, text), el('code', {}, f.url + (f.malware || f.code === 'ONION' ? '' : '\n' + f.code)), el('div.btns', {},
    f.code === 'ONION' ? b('Im Tor-Fenster öffnen', () => native.windowTor(f.url), '.main') :
    f.malware ? [b('Zurück', () => (t.hi > 0 ? step(t, -1) : go(t, START)), '.main'), b('Trotzdem öffnen', async () => { if (await ask({ title: f.phishing ? 'Betrugsseite trotzdem öffnen?' : 'Schadseite trotzdem öffnen?', text: `Priel schützt dich auf ${h} dann nicht mehr vor dieser Warnung, bis du das Fenster schließt.`, ok: 'Trotzdem öffnen' })) { await native.allow('malware', f.url); go(t, f.url, { history: true }); } })]
      : [retry, plain ? b('Ohne Verschlüsselung öffnen', async () => { if (await ask({ title: 'Ohne Verschlüsselung öffnen?', text: `Andere im selben Netz könnten mitlesen, was du auf ${h} siehst und eingibst.`, ok: 'Öffnen' })) { await native.allow('http', f.url); go(t, 'http:' + f.url.slice(6), { history: true }); } }) : null])));
}

function toggleEngine() {
  const t = active;
  if (!/^https?:/.test(t.url)) return;
  const e = t.engine === 'priel' ? 'chromium' : 'priel';
  store.settings.hosts[hostOf(t.url)] = e; // Wahl pro Website merken
  save();
  go(t, t.url, { history: true, engine: e });
}

// ---------- Zeichnen ----------
const viewSize = () => ({ width: Math.max(1, Math.floor(view.clientWidth / zoom)), height: Math.max(1, Math.floor(view.clientHeight / zoom)) });
let queued = false;

function draw() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => {
    queued = false;
    const p = active && pageOf(active);
    if (!p?.doc) return;
    const s = devicePixelRatio * zoom, w = Math.round(view.clientWidth * devicePixelRatio), h = Math.round(view.clientHeight * devicePixelRatio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    p.draw(ctx, s);
    dev.overlay(ctx, p, s);
    const th = $('#thumb'), H = view.clientHeight, ratio = p.viewport.height / p.docSize.height;
    th.hidden = ratio >= 0.999;
    if (!th.hidden) {
      const k = Math.max(32, H * ratio);
      th.style.height = k + 'px';
      th.style.transform = `translateY(${p.scroll.y / Math.max(1, p.docSize.height - p.viewport.height) * (H - k)}px)`;
    }
  });
}

function drawTabs() {
  const groups = [];
  for (const t of tabs) {
    if (t.ws !== space) continue;
    let g = groups.find(x => x.id === t.island);
    if (!g) groups.push(g = { id: t.island, tabs: [] });
    g.tabs.push(t);
  }
  $('#tabs').replaceChildren(...groups.map(g => {
    const isl = islands.get(g.id);
    const box = el('div.island', {}, el('button.grip', {
      title: isl.folded ? `${g.tabs.length} Tabs ausklappen` : 'Insel einklappen',
      onclick: () => { isl.folded = !isl.folded; if (isl.folded && active.island === g.id) { const o = tabs.find(t => t.ws === space && t.island !== g.id && !islands.get(t.island).folded); if (o) { select(o); return; } isl.folded = false; } drawTabs(); },
      oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: 'Farbe wechseln', run: () => { isl.color = COLORS[(COLORS.indexOf(isl.color) + 1) % COLORS.length]; drawTabs(); } }, { label: 'Insel schließen', run: () => g.tabs.forEach(closeTab) }]); },
    }), isl.folded ? null : g.tabs.map(tabButton));
    box.style.setProperty('--c', isl.color);
    return box;
  }));
}

function tabButton(t) {
  return el('div' + (t.loading ? '.tab.load' : '.tab'), {
    role: 'tab', tabIndex: 0, title: t.title, draggable: true, 'aria-selected': String(t === active),
    onmousedown: e => { if (e.button === 0 && !e.target.closest('.x')) select(t); if (e.button === 1) e.preventDefault(); },
    onauxclick: e => { if (e.button === 1) closeTab(t); },
    onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') select(t); if (e.key === 'Delete') closeTab(t); },
    ondragstart: e => e.dataTransfer.setData('tab', String(t.id)),
    ondragover: e => { if (e.dataTransfer.types.includes('tab')) e.preventDefault(); },
    ondrop: e => {
      const s = tabs.find(x => x.id === +e.dataTransfer.getData('tab'));
      if (!s || s === t) return;
      const from = s.island, r = e.currentTarget.getBoundingClientRect();
      tabs.splice(tabs.indexOf(s), 1);
      s.island = t.island;
      tabs.splice(tabs.indexOf(t) + (e.clientX > r.left + r.width / 2 ? 1 : 0), 0, s);
      if (!tabs.some(x => x.island === from)) islands.delete(from);
      drawTabs();
    },
    oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [
      { label: 'Neu laden', run: () => reload(t) },
      { label: 'Duplizieren', run: () => openFrom(t, t.url) },
      { label: 'Eigene Insel', disabled: tabs.filter(x => x.island === t.island).length < 2, run: () => { const id = nextId++; islands.set(id, { color: COLORS[islands.size % COLORS.length], folded: false }); t.island = id; tabs.splice(tabs.indexOf(t), 1); tabs.push(t); drawTabs(); } },
      { label: `Nach „${SPACES[1 - t.ws].name}“ verschieben`, run: () => moveSpace(t) }, '-',
      { label: 'Tab schließen', hint: 'Strg+W', run: () => closeTab(t) },
      { label: 'Andere Tabs schließen', run: () => { for (const o of tabs.filter(x => x.ws === t.ws && x !== t)) closeTab(o); select(t); } },
    ]); },
  }, favicon(t.url, t.title, t.icon), el('span.t', {}, t.title || 'Neuer Tab'), el('button.x', { title: 'Tab schließen', tabIndex: -1, onclick: e => { e.stopPropagation(); closeTab(t); } }, icon('x')));
}

function moveSpace(t) {
  const from = t.ws, id = nextId++;
  islands.set(id, { color: islands.get(t.island).color, folded: false });
  if (!tabs.some(x => x !== t && x.island === t.island)) islands.delete(t.island);
  t.island = id; t.ws = 1 - from;
  if (lastActive[from] === t) lastActive[from] = null;
  lastActive[t.ws] = t;
  if (t === active) setSpace(from); else drawTabs();
}

const urlBox = $('#url');
function showAddress() {
  if (document.activeElement === urlBox) return;
  const t = active, h = hostOf(t.url);
  urlBox.value = isStart(t.url) ? '' : isSettings(t.url) ? 'Einstellungen' : t.title && t.title !== h && h ? `${h}  –  ${t.title}` : t.title || t.url;
}

function refresh() {
  const t = active;
  if (!t) return;
  drawTabs();
  showAddress();
  const start = isStart(t.url), set = isSettings(t.url), web = t.engine === 'chromium' && !start && !set;
  drawFail(t); drawAsk(t); drawShield(t); drawLock(t);
  $('#settings').hidden = !set;
  $('#start').hidden = !start;
  canvas.hidden = start || set || web;
  $('#thumb').hidden = canvas.hidden;
  for (const x of tabs) x.web?.classList.toggle('off', x !== t);
  $('#views').hidden = !web;
  if (start) { paintWallpaper($('#wall')); drawDial(); }
  $('#b-back').disabled = t.hi <= 0;
  $('#b-fwd').disabled = t.hi >= t.hist.length - 1;
  $('#b-reload').replaceChildren(icon('reload'));
  $('#b-engine').textContent = web ? 'Chromium' : 'Priel';
  $('#b-engine').className = web ? 'chromium' : '';
  $('#b-engine').hidden = !normal || !store.settings.labs || !isWeb(t.url);
  $('#b-engine').title = web ? 'Läuft in Chromium. Klicken für die experimentelle Priel-Engine.' : 'Läuft in der eigenen Engine. Klicken für Chromium.';
  $('#b-star').classList.toggle('on', !!bookmarkOf(t.url));
  $('#b-star').disabled = start || set;
  $('#b-shot').disabled = start || set;
  $('#b-dev').disabled = start || set;
  $('#progress').className = t.loading ? 'on' : '';
  $('#spaces').querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(i === space)));
  const p = pageOf(t);
  if (p) { const v = viewSize(); p.resize(v.width, v.height); draw(); }
  else if (!start && !set && !web) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  const need = p && t.missing?.length && /^https?:/.test(t.url) ? t.missing : null;
  $('#needs').hidden = !need;
  if (need) $('#needs span').textContent = `Diese Seite braucht ${need.join(', ')}. In Chromium läuft sie vollständig.`;
  dev.attach(p);
}

// ---------- Startseite ----------
function drawDial() {
  $('#dial').replaceChildren(...store.dial.map((d, i) => el('button.dial', {
    title: d.url,
    onclick: e => e.ctrlKey ? openFrom(active, d.url) : go(active, d.url),
    onauxclick: e => { if (e.button === 1) openFrom(active, d.url); },
    oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [
      { label: 'In neuem Tab öffnen', run: () => openFrom(active, d.url) },
      { label: 'Bearbeiten', run: async () => { const v = await askSite('Seite bearbeiten', d); if (v) { Object.assign(d, v); save(); drawDial(); } } },
      { label: 'Nach vorn', disabled: !i, run: () => { store.dial.splice(i, 1); store.dial.splice(i - 1, 0, d); save(); drawDial(); } },
      { label: 'Entfernen', run: () => { store.dial.splice(i, 1); save(); drawDial(); } }]); },
  }, el('span.tile', {}, favicon(d.url, d.title, store.icons[originKey(d.url)])), el('span.n', {}, d.title))),
  el('button.dial', { onclick: async () => { const v = await askSite('Seite hinzufügen', {}); if (v) { store.dial.push(v); save(); drawDial(); } } }, el('span.tile', {}, icon('plus')), el('span.n', {}, 'Seite hinzufügen')));
}

async function askSite(title, d) {
  const v = await ask({ title, fields: [{ name: 'url', label: 'Adresse', value: d.url }, { name: 'title', label: 'Name', value: d.title }], check: x => !x.url ? 'Gib eine Adresse ein.' : toURL(x.url) === searchURL(x.url) ? 'Das ist keine gültige Adresse.' : null });
  return v && { url: toURL(v.url), title: v.title || hostOf(toURL(v.url)) };
}

// ---------- Lesezeichen und Verlauf ----------
let panel = null;
function showPanel(kind) {
  panel = panel === kind ? null : kind;
  const p = $('#panel');
  p.hidden = !panel;
  if (!panel) return;
  if (kind === 'downloads') { drawDownloads(); return; }
  const filter = el('input.filter', { placeholder: kind === 'marks' ? 'Lesezeichen durchsuchen' : 'Verlauf durchsuchen', oninput: () => fill() });
  const list = el('div.list');
  const row = (d, acts) => el('div.row', {}, favicon(d.url, d.title, store.icons[originKey(d.url)]), el('button.go', { title: d.url, onclick: e => { e.ctrlKey ? openFrom(active, d.url) : go(active, d.url); showPanel(kind); } }, el('span', {}, d.title), el('small', {}, d.at ? new Date(d.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + '  ' + hostOf(d.url) : hostOf(d.url) || d.url)), acts);
  const act = (name, title, run, on) => el('button.act' + (on ? '.on' : ''), { title, onclick: () => { run(); save(); fill(); drawPins(); refresh(); } }, icon(name));
  const fill = () => {
    const q = filter.value.toLowerCase();
    const src = (kind === 'marks' ? store.bookmarks : store.history).filter(b => (b.title + b.url).toLowerCase().includes(q)).slice(0, 400);
    let day = '';
    list.replaceChildren(...src.flatMap(b => {
      if (kind === 'marks') return [row(b, [act('pin', b.pinned ? 'Aus der Seitenleiste lösen' : 'An die Seitenleiste heften', () => { b.pinned = !b.pinned; }, b.pinned), act('edit', 'Bearbeiten', async () => { const v = await askSite('Lesezeichen bearbeiten', b); if (v) { Object.assign(b, v); save(); fill(); drawPins(); refresh(); } }), act('x', 'Entfernen', () => store.bookmarks.splice(store.bookmarks.indexOf(b), 1))])];
      const d = new Date(b.at).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
      const head = d !== day ? [el('div.day', {}, day = d)] : [];
      return [...head, row(b, [act('x', 'Aus dem Verlauf entfernen', () => store.history.splice(store.history.indexOf(b), 1))])];
    }));
    if (!src.length) list.append(el('div.none', {}, q ? 'Nichts gefunden.' : kind === 'marks' ? 'Noch keine Lesezeichen. Mit Strg+D speicherst du die aktuelle Seite.' : 'Noch keine besuchten Seiten.'));
  };
  p.replaceChildren(el('h2', {}, kind === 'marks' ? 'Lesezeichen' : 'Verlauf', kind === 'history' ? el('button', { onclick: async () => { if (await ask({ title: 'Verlauf leeren?', text: 'Alle Einträge werden dauerhaft gelöscht.', ok: 'Verlauf leeren' })) { store.history = []; save(); fill(); } } }, 'Verlauf leeren') : null), filter, list);
  fill();
  filter.focus();
}

function star() {
  const t = active, b = bookmarkOf(t.url);
  if (isUI(t.url)) return;
  if (b) store.bookmarks.splice(store.bookmarks.indexOf(b), 1);
  else store.bookmarks.unshift({ url: t.url, title: t.title || hostOf(t.url), pinned: false });
  save(); refresh(); drawPins();
  if (panel === 'marks') { panel = null; showPanel('marks'); }
}

function drawPins() {
  $('#pins').replaceChildren(...store.bookmarks.filter(b => b.pinned).slice(0, 8).map(b => el('button', { title: b.title, onclick: e => e.ctrlKey ? openFrom(active, b.url) : openPinned(b.url), oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: 'Loslösen', run: () => { b.pinned = false; save(); drawPins(); } }]); } }, favicon(b.url, b.title, store.icons[originKey(b.url)]))));
}

function openPinned(url) {
  const t = tabs.find(x => x.ws === space && originKey(x.url) === originKey(url));
  if (t) select(t); else if (isStart(active.url)) go(active, url); else openTab(url);
}

// ---------- Adresszeile ----------
let sugg = [], si = -1;
function suggest() {
  const q = urlBox.value.trim().toLowerCase();
  const seen = new Set();
  sugg = q ? [...store.bookmarks, ...store.history].filter(b => (b.url + ' ' + b.title).toLowerCase().includes(q) && !seen.has(b.url) && seen.add(b.url)).slice(0, 7) : [];
  si = -1;
  drawSuggest();
}
function drawSuggest() {
  $('#suggest').hidden = !sugg.length;
  $('#suggest').replaceChildren(...sugg.map((b, i) => el('button' + (i === si ? '.on' : ''), { tabIndex: -1, onpointerdown: e => { e.preventDefault(); go(active, b.url); urlBox.blur(); } }, favicon(b.url, b.title, store.icons[originKey(b.url)]), el('span', {}, b.title), el('span.u', {}, b.url))));
}
urlBox.onfocus = () => { urlBox.value = isStart(active.url) ? '' : active.url; urlBox.select(); };
urlBox.onblur = () => { sugg = []; drawSuggest(); showAddress(); };
urlBox.oninput = suggest;
urlBox.onkeydown = e => {
  if (e.key === 'Enter' && urlBox.value.trim()) {
    const u = si >= 0 ? sugg[si].url : toURL(urlBox.value);
    if (e.altKey) openTab(u); else go(active, u);
    urlBox.blur();
    if (!canvas.hidden) canvas.focus();
  } else if (e.key === 'Escape') urlBox.blur();
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sugg.length) { si = (si + (e.key === 'ArrowDown' ? 1 : -1) + sugg.length) % sugg.length; drawSuggest(); } else return;
  e.preventDefault();
};

// ---------- Eingaben auf der Seite ----------
const cur = () => active && pageOf(active);
const at = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / zoom, (e.clientY - r.top) / zoom]; };
canvas.onpointermove = e => {
  const p = cur();
  if (!p) return;
  const [x, y] = at(e);
  if (dev.picking) { dev.hover(p.hit(x, y)); canvas.style.cursor = 'crosshair'; return; }
  canvas.style.cursor = p.mouseMove(x, y, e);
  $('#hint').textContent = p.linkURL(x, y) || '';
};
canvas.onpointerdown = e => {
  const p = cur();
  if (!p) return;
  canvas.focus();
  if (e.button === 3 || e.button === 4) { step(active, e.button === 3 ? -1 : 1); return; }
  if (e.button === 2) return;
  const [x, y] = at(e);
  if (dev.picking) { dev.pick(p.hit(x, y)); return; }
  canvas.setPointerCapture(e.pointerId);
  p.mouseDown(x, y, e);
  if (e.button === 1) e.preventDefault();
};
canvas.onpointerup = e => { const p = cur(); if (p && e.button < 2 && !dev.picking) p.mouseUp(...at(e), e); };
canvas.onpointerleave = () => { $('#hint').textContent = ''; };
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  if (e.ctrlKey) { setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)); return; }
  const k = e.deltaMode === 1 ? 16 : 1;
  cur()?.wheel(...at(e), (e.shiftKey ? e.deltaY : e.deltaX) * k / zoom, (e.shiftKey ? 0 : e.deltaY) * k / zoom);
}, { passive: false });
canvas.oncontextmenu = e => {
  e.preventDefault();
  const p = cur();
  if (!p) return;
  const [x, y] = at(e), link = p.linkURL(x, y), n = p.hit(x, y), sel = p.selection?.text();
  if (!p.mouse('contextmenu', x, y, e)) return;
  menu(e.clientX, e.clientY, [
    ...(link ? [{ label: 'Link in neuem Tab öffnen', run: () => openFrom(active, link) }, { label: 'Linkadresse kopieren', run: () => navigator.clipboard.writeText(link) }, '-'] : []),
    ...(sel ? [{ label: 'Kopieren', hint: 'Strg+C', run: () => navigator.clipboard.writeText(sel) }, { label: 'Im Web suchen', run: () => openFrom(active, searchURL(sel)) }, '-'] : []),
    { label: 'Zurück', hint: 'Alt+←', disabled: active.hi <= 0, run: () => step(active, -1) },
    { label: 'Neu laden', hint: 'F5', run: () => reload(active) }, '-',
    { label: 'Element untersuchen', run: () => { dev.open(true); dev.pick(n); } },
  ]);
};
canvas.onkeydown = async e => {
  const p = cur();
  if (!p || shortcut(e)) return;
  if (e.ctrlKey && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === 'c' && p.selection) { navigator.clipboard.writeText(p.selection.text()); e.preventDefault(); return; }
    if (k === 'a') { p.selectAll(); e.preventDefault(); return; }
    if (k === 'v') { e.preventDefault(); p.insert(await navigator.clipboard.readText()); return; }
  }
  if (e.key === 'Escape' && dev.picking) { dev.stopPick(); return; }
  if (p.key(e)) e.preventDefault();
};
canvas.onkeyup = e => cur()?.keyUp(e);

$('#thumb').onpointerdown = e => {
  const p = cur(), th = $('#thumb');
  if (!p) return;
  th.setPointerCapture(e.pointerId);
  th.classList.add('drag');
  const y0 = e.clientY, s0 = p.scroll.y;
  th.onpointermove = m => p.scrollTo(s0 + (m.clientY - y0) / (view.clientHeight - th.offsetHeight) * (p.docSize.height - p.viewport.height));
  th.onpointerup = () => { th.onpointermove = null; th.classList.remove('drag'); };
};

function setZoom(z) {
  zoom = Math.max(0.4, Math.min(3, Math.abs(z - 1) < 0.03 ? 1 : z));
  for (const t of tabs) try { t.web?.setZoomFactor(zoom); } catch { /* noch nicht bereit */ }
  refresh();
}

// ---------- Tastenkürzel ----------
function shortcut(e) {
  const k = e.key.toLowerCase(), c = e.ctrlKey && !e.altKey;
  const own = tabs.filter(t => t.ws === space && !islands.get(t.island).folded);
  const run = {
    'c+t': () => openTab(), 'c+w': () => closeTab(active), 'c+l': () => urlBox.focus(), 'c+r': () => reload(active), f5: () => reload(active),
    'c+d': star, 'c+j': () => showPanel('downloads'), 'c+f': openFind, 'c+p': () => active.web?.print(), 'c+n': () => openTab(), 'c+s+n': () => native.windowPrivate(), 'c+,': () => openSettings(), f11: () => native.full(!document.body.classList.contains('full')), 'c+s+r': () => reload(active, true), 'c+b': () => showPanel('marks'), 'c+h': () => showPanel('history'), f12: () => toggleDev(), 'c+s+i': () => toggleDev(),
    'c+tab': () => select(own[(own.indexOf(active) + 1) % own.length]), 'c+s+tab': () => select(own.at(own.indexOf(active) - 1)),
    'c+s+t': () => { const l = closed.pop(); if (l) openTab(l.url, { ws: l.ws }); },
    'c++': () => setZoom(zoom * 1.1), 'c+=': () => setZoom(zoom * 1.1), 'c+-': () => setZoom(zoom / 1.1), 'c+0': () => setZoom(1), 'c+s++': () => setZoom(zoom * 1.1),
    'a+arrowleft': () => step(active, -1), 'a+arrowright': () => step(active, 1),
  }[(c ? 'c+' : '') + (e.altKey && !e.ctrlKey ? 'a+' : '') + (e.shiftKey && c ? 's+' : '') + k];
  if (!run) return false;
  e.preventDefault?.();
  run();
  return true;
}
addEventListener('keydown', e => {
  if (e.target === canvas || $('#dlg').open) return;
  if (!shortcut(e) && e.key === 'Escape' && panel) showPanel(panel);
});
native.on('shortcut', shortcut);
native.on('open-tab', (url, { focus = false } = {}) => { if (!url) return; openFrom(active, url[0] === '?' ? searchURL(url.slice(1)) : url, focus); });
native.on('select-tab', id => { const t = tabs.find(x => x.wid === id); if (t) select(t); });
native.on('close-tab', id => { const t = tabs.find(x => x.wid === id); if (t) closeTab(t); });
native.on('full', on => { document.body.classList.toggle('full', on); if (!on) native.full(false); });
native.on('blocked', (id, n, hosts) => { const t = tabs.find(x => x.wid === id); if (t) { t.blocked = n; t.hosts = hosts; if (t === active) drawShield(t); } });
native.on('malware', warned);
function warned(id, url, phishing) { const t = tabs.find(x => x.wid === id); if (!t) { early.set(id, [url, phishing]); if (early.size > 20) early.delete(early.keys().next().value); } else { t.fail = { url, malware: true, phishing, code: '' }; t.url = url; t.title = 'Warnung'; t.loading = false; if (t.hist[t.hi]) t.hist[t.hi].url = url; refresh(); } }

// ---------- Schutz ----------
function drawLock(t) {
  const b = $('#b-lock'), onion = isOnion(t.url), secure = (t.url.startsWith('https:') || onion) && !t.fail;
  b.hidden = !isWeb(t.url) || !!t.fail;
  b.replaceChildren(icon(secure ? 'lock' : 'warn'), secure ? '' : 'Nicht sicher');
  b.className = secure ? '' : 'bad';
  b.title = onion ? 'Tor verschlüsselt die Verbindung bis zur .onion-Seite' : secure ? 'Die Verbindung ist verschlüsselt' : 'Die Verbindung ist nicht verschlüsselt. Gib hier keine Passwörter ein.';
}
const siteKey = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const siteOn = t => store.settings.sites[siteKey(t.url)] !== false;
function drawShield(t) {
  const b = $('#b-shield'), web = isWeb(t.url) && t.engine === 'chromium';
  b.disabled = !web;
  b.className = web && siteOn(t) ? 'on' : '';
  b.replaceChildren(icon('shield'), web && siteOn(t) && t.blocked ? el('span', {}, t.blocked > 999 ? '999+' : String(t.blocked)) : '');
}
let popClose = null;
function pop(anchor, ...kids) {
  popClose?.();
  const p = $('#pop'), r = anchor.getBoundingClientRect();
  p.replaceChildren(...kids);
  p.hidden = false;
  p.style.top = r.bottom + 8 + 'px';
  p.style.left = Math.max(4, Math.min(r.right - p.offsetWidth, innerWidth - p.offsetWidth - 6)) + 'px';
  const away = e => { if (!p.contains(e.target) && !anchor.contains(e.target)) popClose?.(); };
  popClose = () => { p.hidden = true; removeEventListener('pointerdown', away, true); removeEventListener('blur', popClose); popClose = null; };
  addEventListener('pointerdown', away, true);
  addEventListener('blur', popClose);
}
$('#b-shield').onclick = e => {
  if (popClose) { popClose(); return; }
  const t = active, h = siteKey(t.url), on = siteOn(t);
  pop(e.currentTarget, el('h2', {}, h), el('div.set', {}, el('div', {}, el('b', {}, on ? 'Schutz ist an' : 'Schutz ist aus'), el('p', {}, on ? `${t.blocked || 0} Anfragen blockiert` : 'Werbung, Tracker und fremde Cookies werden hier nicht blockiert.')),
    el('button.switch', { role: 'switch', 'aria-checked': String(on), 'aria-label': 'Schutz für ' + h, onclick: () => { if (on) store.settings.sites[h] = false; else delete store.settings.sites[h]; applySettings(); popClose?.(); reload(t); refresh(); } })),
  on && t.hosts?.length ? el('ul', {}, t.hosts.map(([n, c]) => el('li', {}, el('span', {}, n), el('span', {}, String(c))))) : '', el('button.link', { onclick: () => { popClose?.(); openSettings('privacy'); } }, 'Alle Schutzeinstellungen'));
};

// ---------- Berechtigungen ----------
native.on('permission', p => {
  const t = tabs.find(x => p.gone ? x.ask?.id === p.id : x.wid === p.tab);
  if (!t) { if (!p.gone) native.permission(p.id, null); return; }
  if (p.gone) t.ask = null; else { if (t.ask) native.permission(t.ask.id, null); t.ask = p; }
  if (t === active) drawAsk(t);
});
async function answer(t, ok) { const a = t.ask; t.ask = null; const perms = await native.permission(a.id, ok); if (perms && ok !== null) { store.settings.perms = perms; save(); redrawIf('perms'); } if (t === active) drawAsk(t); }
function drawAsk(t) {
  const b = $('#askbar');
  b.hidden = !t.ask && !t.save;
  if (!t.ask && t.save) {
    const s = t.save, done = what => { t.save = null; native.pwSave(t.wid, what).then(r => { if (r?.error) ask({ title: 'Das hat nicht geklappt', text: r.error, ok: 'OK', cancel: null }); }); drawAsk(t); };
    b.replaceChildren(icon('key'), el('span', {}, s.update ? 'Neues Passwort für ' : 'Passwort für ', el('b', {}, s.user ? `${s.user} (${s.host})` : s.host), s.update ? ' übernehmen?' : ' speichern?'), s.update ? null : el('button.btn', { onclick: () => done('never') }, 'Nie'), el('button.btn.main', { onclick: () => done('save') }, s.update ? 'Übernehmen' : 'Speichern'), el('button.no', { title: 'Jetzt nicht', onclick: () => done('later') }, icon('x')));
    return;
  }
  if (t.ask) b.replaceChildren(el('span', {}, el('b', {}, t.ask.host), ' möchte verwenden: ' + permName(t.ask.key)), el('button.btn', { onclick: () => answer(t, false) }, 'Blockieren'), el('button.btn.main', { onclick: () => answer(t, true) }, 'Erlauben'), el('button.no', { title: 'Jetzt nicht', onclick: () => answer(t, null) }, icon('x')));
}

// ---------- Passwörter ----------
native.on('pw-save', (id, s) => { const t = tabs.find(x => x.wid === id); if (t) { t.save = s; if (t === active) drawAsk(t); } });
native.on('pw', () => redrawIf('pw'));
// Die Auswahl zeichnet der Browser über der Seite. Die Seite sieht nur, was du auswählst.
let pwTimer = null, pwTab = null;
const pwHide = () => { $('#pwpop').hidden = true; pwTab = null; };
native.on('pw-field', (id, f) => {
  clearTimeout(pwTimer);
  if (!f) { if (id === pwTab) pwTimer = setTimeout(() => { if (!$('#pwpop').matches(':hover')) pwHide(); }, 250); return; }
  if (!active || id !== active.wid) return;
  const p = $('#pwpop'), r = active.web.getBoundingClientRect(), t = active;
  const fill = async x => { pwHide(); const e = await native.pwFill(t.wid, x); if (e?.error) ask({ title: 'Das hat nicht geklappt', text: e.error, ok: 'OK', cancel: null }); else t.web.focus(); };
  p.replaceChildren(...(f.locked ? [el('button', { onclick: async () => { pwHide(); await unlock(); } }, icon('lock'), el('span', {}, 'Passwortspeicher entsperren'))]
    : [...(f.fresh ? [el('button', { onclick: () => fill(null) }, icon('key'), el('span', {}, 'Sicheres Passwort vorschlagen'))] : []), ...f.items.map(i => el('button', { onclick: () => fill(i.id) }, icon('key'), el('span', {}, i.user || 'Ohne Benutzername', el('small', {}, f.host)))), el('button.sub', { onclick: () => { pwHide(); openSettings('pw'); } }, 'Passwörter verwalten')]));
  pwTab = id;
  p.hidden = false;
  p.style.left = Math.max(r.left + 4, Math.min(r.left + f.x * zoom, innerWidth - p.offsetWidth - 8)) + 'px';
  const below = r.top + (f.y + f.h) * zoom + 4;
  p.style.top = Math.max(r.top + 4, below + p.offsetHeight > innerHeight - 6 ? r.top + f.y * zoom - p.offsetHeight - 4 : below) + 'px';
});
$('#pwpop').onmouseleave = () => { pwTimer = setTimeout(pwHide, 1500); };
$('#pwpop').onmouseenter = () => clearTimeout(pwTimer);

// ---------- Updates ----------
const showUpdate = u => { const b = $('#b-update'); b.hidden = u.state !== 'ready'; b.title = `Priel ${u.version} ist bereit. Klicke, um neu zu starten.`; redrawIf('about'); };
native.on('update', showUpdate);
$('#b-update').onclick = async () => { if (await ask({ title: 'Jetzt aktualisieren?', text: 'Priel startet neu. Private Fenster und Tor-Fenster werden dabei geschlossen.', ok: 'Neu starten' })) { await flush(); native.updateInstall(); } };

// ---------- Suche auf der Seite ----------
const findBox = $('#find input');
function openFind() { if (!active.web) return; $('#find').hidden = false; findBox.focus(); findBox.select(); if (findBox.value) active.web.findInPage(findBox.value); }
function closeFind() { if ($('#find').hidden) return; $('#find').hidden = true; for (const t of tabs) if (t.web && t.wid) t.web.stopFindInPage('keepSelection'); active?.web?.focus(); }
const findNext = forward => findBox.value && active.web?.findInPage(findBox.value, { forward, findNext: false });
findBox.oninput = () => { if (findBox.value) active.web?.findInPage(findBox.value); else { active.web?.stopFindInPage('clearSelection'); $('#find span').textContent = ''; } };
findBox.onkeydown = e => { if (e.key === 'Escape') { closeFind(); e.stopPropagation(); } };
$('#find').onsubmit = e => { e.preventDefault(); findNext(true); };
for (const [c, i, f] of [['prev', 'back', () => findNext(false)], ['next', 'fwd', () => findNext(true)], ['no', 'x', closeFind]]) { const b = $('#find .' + c); b.append(icon(i)); b.onclick = f; }

// ---------- Downloads ----------
let downloads = await native.downloads();
const size = n => n > 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
native.on('download', d => {
  const i = downloads.findIndex(x => x.id === d.id);
  if (i < 0) { downloads.unshift(d); if (panel !== 'downloads') showPanel('downloads'); } else downloads[i] = d;
  $('#b-downloads').classList.toggle('busy', downloads.some(x => x.state === 'run'));
  if (panel === 'downloads') drawDownloads();
});
function drawDownloads() {
  const act = (d, name, title, a) => el('button.act.on.plain', { title, 'aria-label': title, onclick: async () => {
    if (a === 'open' && d.risky && !await ask({ title: `„${d.name}“ öffnen?`, text: 'Dateien dieses Typs können Programme ausführen und deinem Computer schaden. Öffne sie nur, wenn du der Quelle vertraust.', ok: 'Öffnen' })) return;
    const r = await native.downloadAct(d.id, a);
    if (r?.error) ask({ title: 'Das hat nicht geklappt', text: r.error, ok: 'OK', cancel: null });
    downloads = await native.downloads(); drawDownloads();
  } }, icon(name));
  const text = d => ({ done: size(d.got) + '  ' + hostOf(d.url), run: `${size(d.got)}${d.size ? ' von ' + size(d.size) : ''}${d.speed ? '  ' + size(d.speed) + '/s' : ''}`, pause: 'Angehalten', stop: 'Unterbrochen', cancel: 'Abgebrochen', fail: 'Fehlgeschlagen' }[d.state]);
  $('#panel').replaceChildren(el('h2', {}, 'Downloads', downloads.length ? el('button', { onclick: async () => { await native.downloadAct(null, 'clear'); downloads = await native.downloads(); drawDownloads(); } }, 'Liste leeren') : null),
    el('div.list', {}, downloads.length ? downloads.map(d => { const live = ['run', 'pause', 'stop'].includes(d.state), bar = live && d.size ? el('i.bar') : null; if (bar) bar.style.setProperty('--p', d.got / d.size); return el('div.row', {}, el('div.go', {}, el('span', { title: d.name }, d.name), el('small', {}, text(d)), bar),
      d.state === 'done' ? [act(d, 'play', 'Öffnen', 'open'), act(d, 'folder', 'Im Ordner zeigen', 'show')] : null, d.state === 'run' ? act(d, 'pause', 'Anhalten', 'pause') : null, d.state === 'pause' || d.state === 'stop' ? act(d, 'play', 'Fortsetzen', 'resume') : null, act(d, 'x', live ? 'Abbrechen' : 'Aus der Liste entfernen', live ? 'cancel' : 'drop')); }) : el('div.none', {}, 'Noch keine Downloads.')));
}

// ---------- VPN, Tor, Erweiterungen ----------
function showVpn(v) {
  const b = $('#b-vpn');
  b.hidden = !v.on || info.kind === 'tor';
  b.textContent = 'VPN'; b.className = v.state;
  b.title = { on: 'VPN ist verbunden', connecting: 'VPN wird verbunden. Bis dahin ist der Datenverkehr blockiert.', error: 'VPN-Fehler: ' + v.error }[v.state] || 'VPN';
  redrawIf('vpn');
}
native.on('vpn', showVpn);
$('#b-vpn').onclick = () => openSettings('vpn');
native.on('tor', s => { redrawIf('tor'); if (info.kind === 'tor') showTor(s); });
let torWas = '';
function showTor(s) {
  torOn = s.state === 'on';
  $('#kind').textContent = s.state === 'on' ? 'Tor' : s.state === 'error' ? 'Tor: Fehler' : s.error ? 'Tor wird blockiert' : s.bridge ? `Tor verbindet über Brücke: ${s.progress} %` : `Tor verbindet: ${s.progress} %`;
  $('#kind').title = s.error;
  if (s.error) $('#start .about').textContent = s.error;
  $('#kind').className = s.state;
  $('#q').disabled = s.state !== 'on';
  $('#q').placeholder = s.state === 'on' ? 'Über Tor suchen' : s.state === 'error' ? 'Tor konnte nicht starten' : 'Tor verbindet sich';
  // Auch Seiten, deren Verbindung beim Wechsel auf eine Brücke abgerissen ist, laden jetzt neu.
  if (s.state === 'on') for (const t of tabs) if (t.fail && !t.fail.malware && (/PROXY|SOCKS/.test(t.fail.code) || torWas !== 'on')) go(t, t.fail.url, { history: true });
  torWas = s.state;
}
async function drawExts() {
  const list = normal ? await native.extList() : [];
  $('#exts').replaceChildren(...list.filter(e => e.on && e.action).map(e => el('button', { title: e.name, 'aria-label': e.name, onclick: ev => { const r = ev.currentTarget.getBoundingClientRect(); native.extClick(e.id, active.wid || -1, { x: r.x, y: r.y, width: r.width, height: r.height }); } }, e.icon ? el('img', { src: e.icon, alt: '' }) : icon('puzzle'), e.badge ? el('span', {}, e.badge) : null)));
}
native.on('ext', () => { drawExts(); redrawIf('ext'); });
function openSettings(section = 'general') { const u = SETTINGS + section, t = tabs.find(x => x.ws === space && isSettings(x.url)); if (t) { go(t, u, { replace: true }); select(t); } else if (isStart(active.url)) go(active, u); else openTab(u); }

// ---------- Aktionen ----------
function toggleDev() {
  if (active.web) { active.web.isDevToolsOpened() ? active.web.closeDevTools() : active.web.openDevTools(); return; }
  if (!isUI(active.url)) dev.open();
}

async function shot() {
  const name = (active.title || 'Seite').replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80).trim() + '.png';
  const blob = active.web ? await (async () => { const img = await loadImage(await (await fetch((await active.web.capturePage()).toDataURL())).arrayBuffer(), 'image/png'); const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); return new Promise(r => c.toBlob(r)); })() : await new Promise(r => canvas.toBlob(r));
  await native.savePng(name, new Uint8Array(await blob.arrayBuffer()));
}

function moreMenu(e) {
  const r = e.currentTarget.getBoundingClientRect();
  menu(r.right + 6, r.bottom - 10, [
    { label: 'Neuer Tab', hint: 'Strg+T', run: () => openTab() },
    { label: 'Privates Fenster', hint: 'Strg+Umschalt+N', run: () => native.windowPrivate() },
    { label: 'Tor-Fenster', run: () => native.windowTor() },
    { label: 'Profile', run: () => openSettings('profiles') }, '-',
    { label: 'Geschlossenen Tab öffnen', hint: 'Strg+Umschalt+T', disabled: !closed.length, run: () => { const l = closed.pop(); openTab(l.url, { ws: l.ws }); } },
    { label: 'Datei öffnen', run: async () => { const u = await native.openFile(); if (u) openTab(u); } },
    { label: 'Auf der Seite suchen', hint: 'Strg+F', disabled: !active.web, run: openFind },
    { label: 'Drucken', hint: 'Strg+P', disabled: !active.web, run: () => active.web.print() },
    { label: 'Zoom zurücksetzen', hint: Math.round(zoom * 100) + ' %', run: () => setZoom(1) }, '-',
    { label: 'Passwörter', disabled: info.kind === 'tor', run: () => openSettings('pw') },
    { label: 'Erweiterungen', run: () => openSettings('ext') },
    { label: 'Daten löschen', run: () => openSettings('data') },
    { label: 'Einstellungen', hint: 'Strg+,', run: () => openSettings() },
    { label: 'Entwicklerwerkzeuge', hint: 'F12', disabled: isUI(active.url), run: toggleDev },
  ]);
}

// ---------- Start ----------
const dev = new DevTools($('#dev'), { redraw: draw, layout: () => refresh(), button: $('#b-dev') });

for (const [id, name, run] of [['b-new', 'plus', () => openTab()], ['b-back', 'back', () => step(active, -1)], ['b-fwd', 'fwd', () => step(active, 1)], ['b-reload', 'reload', () => reload(active)], ['b-star', 'heart', star], ['b-shot', 'camera', shot], ['b-dev', 'code', toggleDev], ['b-marks', 'heart', () => showPanel('marks')], ['b-history', 'clock', () => showPanel('history')], ['b-downloads', 'down', () => showPanel('downloads')], ['b-settings', 'gear', () => openSettings()], ['b-more', 'more', moreMenu], ['logo', 'logo', () => isStart(active.url) ? $('#q').focus() : openTab()]]) {
  const b = $('#' + id);
  b.append(icon(name));
  b.setAttribute('aria-label', b.title);
  b.onclick = run;
}
$('#b-engine').onclick = toggleEngine;
$('#needs .go').onclick = toggleEngine;
$('#needs .no').append(icon('x'));
$('#needs .no').onclick = () => { active.missing = null; refresh(); };
$('#spaces').append(...SPACES.map((s, i) => el('button', { title: 'Arbeitsbereich ' + s.name, onclick: () => setSpace(i) }, icon(s.icon))));
$('.search-mark').append(icon('logo'));
$('#search button').append(icon('search'));
$('#search').onsubmit = e => { e.preventDefault(); const v = $('#q').value.trim(); if (v) { $('#q').value = ''; go(active, toURL(v)); canvas.focus(); } };
addEventListener('pointerdown', e => { if (panel && !$('#panel').contains(e.target) && !e.target.closest('#side, #menu, #dlg')) showPanel(panel); });
new ResizeObserver(() => refresh()).observe(view);

initSettings({ open: u => openTab(u), section: k => { if (isSettings(active.url)) { active.url = SETTINGS + k; if (active.hist[active.hi]) active.hist[active.hi].url = active.url; } }, changed: () => { drawPins(); refresh(); } });
await loadStore();
document.body.dataset.kind = info.kind;
if (info.kind === 'private') { $('#kind').textContent = 'Privat'; $('#q').placeholder = 'Privat suchen'; $('#start .about').textContent = 'Verlauf, Cookies und Websitedaten verschwinden, sobald du dieses Fenster schließt. Downloads bleiben. Websites, dein Netzwerk und dein Internetanbieter können deine Aktivität weiterhin sehen.'; }
if (info.kind === 'tor') { showTor(info.tor); $('#start .about').textContent = 'Dieses Fenster leitet alles über das Tor-Netzwerk. Verlauf und Cookies verschwinden beim Schließen. Vor Wiedererkennung schützt der Tor Browser besser.'; }
$('#kind').hidden = normal;
$('#start .about').hidden = normal;
$('#b-history').hidden = !normal;
showVpn(info.vpn);
showUpdate(await native.update());
drawPins();
drawExts();
const old = normal && store.settings.restore ? store.tabs.filter(t => isWeb(t.url)) : [];
if (old.length) {
  const groups = new Map();
  for (const o of old) { const t = openTab(o.url, { ws: o.ws ? 1 : 0, title: o.title, lazy: true, focus: false, island: groups.get(o.island) }); if (!groups.has(o.island)) groups.set(o.island, t.island); }
  select(tabs.find(t => t.ws === 0) || tabs[0]);
}
if (info.start) openTab(info.start); else if (!old.length) openTab();
setInterval(() => { if (!normal || !store.settings.restore) return; const now = tabs.filter(t => isWeb(t.url)).map(t => ({ url: t.url, title: t.title, ws: t.ws, island: t.island })); if (JSON.stringify(now) !== JSON.stringify(store.tabs)) { store.tabs = now; save(); } }, 2000);
addEventListener('beforeunload', () => { flush(); });

// Lebende Bindungen, die Tests der App lesen.
export { active, step };
