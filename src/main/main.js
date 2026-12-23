// Hauptprozess: Fenster, Profile, Sitzungen, Netzwerk, Dateien.
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, net, protocol, safeStorage, session, shell, webContents } from 'electron';
import { readFile, writeFile, rename, mkdir, rm } from 'node:fs/promises';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Shields, DEFAULT_SHIELDS, hostname, bare, siteOf } from './shields.js';
import { Tor, Vpn, parseWireGuard } from './tunnel.js';
import { Extensions } from './extensions.js';
import { Vault, generate, originOf } from './vault.js';
import { Updater } from './updater.js';
import UPDATE from './update-source.js';

const ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const VENDOR = app.isPackaged ? path.join(process.resourcesPath, 'vendor') : path.join(ROOT, 'vendor');
const LEGAL = app.isPackaged ? path.join(process.resourcesPath, 'legal') : path.join(ROOT, 'legal');
const PAGES = path.join(ROOT, 'src/pages');
const SERVED = ['src/ui', 'src/engine', 'node_modules/quickjs-emscripten-core', 'node_modules/@jitl'].map(d => path.join(ROOT, d) + path.sep);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };
const CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'sha256-IMPORTMAP'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' data:; frame-src http: https:; base-uri 'none'; form-action 'none'";
const MAX_BODY = 64 * 1024 * 1024;

app.enableSandbox();
protocol.registerSchemesAsPrivileged([{ scheme: 'priel', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.setName('Priel');
const first = app.requestSingleInstanceLock();
if (!first) app.exit(0);

const data = (...p) => path.join(app.getPath('userData'), ...p);
const chromeUA = () => session.defaultSession.getUserAgent().replace(/\s(Electron|priel-browser|Priel)\/\S+/gi, '');
const readJSON = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return d; } };
const writing = new Map();
/** Erst vollständig schreiben, dann umbenennen: ein Absturz hinterlässt nie eine halbe Datei. */
const writeJSON = (f, v) => { const job = (writing.get(f) || Promise.resolve()).catch(() => {}).then(async () => { await mkdir(path.dirname(f), { recursive: true }); await writeFile(f + '.tmp', JSON.stringify(v)); await rename(f + '.tmp', f); }); writing.set(f, job); return job; };

async function serveApp(req) {
  const u = new URL(req.url);
  const file = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
  if (u.host !== 'app' || !SERVED.some(d => file.startsWith(d))) return new Response('Nicht gefunden', { status: 404 });
  try {
    const body = await readFile(file);
    const headers = { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' };
    if (file.endsWith('.html')) {
      const { createHash } = await import('node:crypto');
      const map = /<script type="importmap">([^]*?)<\/script>/.exec(body.toString())?.[1] ?? '';
      headers['content-security-policy'] = CSP.replace('IMPORTMAP', createHash('sha256').update(map).digest('base64'));
    }
    return new Response(body, { headers });
  } catch { return new Response('Nicht gefunden', { status: 404 }); }
}

// ---------- Profile und Fenster ----------
const DEFAULT_SETTINGS = { shields: DEFAULT_SHIELDS, sites: {}, perms: {}, dns: 'auto', askDownload: false };
const windows = new Map(); // webContents-ID der Oberfläche -> ctx
const ready = new Map(); // Partition -> vorbereitete Sitzung mit ihrem Kontext
let profiles = [], shields, tor, vpn, updater, prefs = { torBridge: 'auto', autoUpdate: true }, vpnConf = { on: false };
let privateNo = 0;

const profileDir = id => (id === 'main' ? app.getPath('userData') : data('profiles', id));
const storePath = id => path.join(profileDir(id), 'priel.json');
const saveProfiles = () => writeJSON(data('profiles.json'), profiles);

const vaults = new Map(); // Profil -> Passwortspeicher
function vaultOf(profile) {
  if (!vaults.has(profile)) { const v = new Vault(path.join(profileDir(profile), 'passwords.bin'), safeStorage); v.onlock = () => { for (const c of windows.values()) if (c.profile === profile) c.send('pw'); }; vaults.set(profile, v); }
  return vaults.get(profile);
}

/** Kurzes lokales Protokoll: Wer hat ein Fenster geschlossen, was ist abgestürzt? Enthält keine Adressen. */
function note(text) {
  const f = data('ablauf.log');
  try { const old = existsSync(f) ? readFileSync(f, 'utf8').split('\n') : []; if (old.length > 400) writeFileSync(f, old.slice(-200).join('\n')); appendFileSync(f, new Date().toISOString() + ' ' + text + '\n'); } catch { /* nur zur Diagnose */ }
}

/** Ein Kontext gehört zu genau einem Fenster: Profil, Sitzungen, Einstellungen, Downloads. */
function makeCtx(kind, profile) {
  const temp = kind !== 'normal', n = temp ? ++privateNo : 0;
  const base = temp ? `${kind}-${n}` : profile === 'main' ? 'persist:chromium' : 'persist:p-' + profile;
  const stored = readJSON(storePath(profile), {}).settings || {};
  const ctx = {
    kind, profile, temp, web: base, priel: temp ? base + '-priel' : profile === 'main' ? 'persist:priel' : base + '-priel',
    allowed: new Set(), counts: new Map(), secret: randomBytes(32), logins: new Map(), fields: new Map(), asks: new Map(), downloads: temp ? [] : readJSON(path.join(profileDir(profile), 'downloads.json'), []), items: new Map(), win: null, ext: null,
    send(name, ...a) { if (this.win && !this.win.isDestroyed()) this.win.webContents.send('ev:' + name, ...a); },
    shieldsFor(h) {
      const s = this.settings.shields;
      return this.settings.sites[bare(h)] === false ? { malware: s.malware, https: s.https } : s;
    },
    count(wc, why, host) {
      if (!wc || wc.isDestroyed()) return;
      let c = this.counts.get(wc.id);
      if (!c) this.counts.set(wc.id, c = { n: 0, hosts: {} });
      c.n++; c.hosts[host] = (c.hosts[host] || 0) + 1;
      c.timer ??= setTimeout(() => { c.timer = null; this.send('blocked', wc.id, c.n, Object.entries(c.hosts).sort((a, b) => b[1] - a[1]).slice(0, 30)); }, 250);
    },
    blockedPage(wc, url, phishing) { if (wc) this.send('malware', wc.id, url, !!phishing); },
    setSettings(s) { this.settings = { ...DEFAULT_SETTINGS, ...s, shields: { ...DEFAULT_SHIELDS, ...s?.shields }, sites: s?.sites || {}, perms: temp ? this.settings?.perms || {} : s?.perms || {} }; },
  };
  ctx.setSettings(stored);
  return ctx;
}

const DNS = { quad9: 'https://dns.quad9.net/dns-query', cloudflare: 'https://cloudflare-dns.com/dns-query', mullvad: 'https://dns.mullvad.net/dns-query' };
const applyDns = d => app.configureHostResolver(DNS[d] ? { secureDnsMode: 'secure', secureDnsServers: [DNS[d]] } : { secureDnsMode: d === 'off' ? 'off' : 'automatic' });

/** Weg ins Netz: Tor-Fenster nur über Tor, alle anderen über das VPN, falls eingeschaltet. */
async function route(ses, kind) {
  const port = kind === 'tor' ? await tor.reserve() : vpnConf.on ? await vpn.reserve() : 0;
  // Ohne "<-loopback>" würde Chromium lokale Adressen am Proxy vorbeileiten.
  await ses.setProxy(port ? { mode: 'fixed_servers', proxyRules: `socks5://127.0.0.1:${port}`, proxyBypassRules: kind === 'tor' ? '<-loopback>' : '' } : { mode: 'system' });
  await ses.closeAllConnections();
}
async function rerouteAll() {
  await Promise.all([route(session.defaultSession, 'normal'), ...[...ready.values()].map(r => route(r.ses, r.ctx.kind))]);
  for (const wc of webContents.getAllWebContents()) rtc(wc);
}
const ctxOfSession = ses => [...ready.values()].find(r => r.ses === ses)?.ctx;
const rtc = wc => { const c = ctxOfSession(wc.session); if (c) wc.setWebRTCIPHandlingPolicy(c.kind === 'tor' || vpnConf.on ? 'disable_non_proxied_udp' : 'default_public_interface_only'); };

const AUTO = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);
const ASKED = new Set(['media', 'geolocation', 'notifications', 'clipboard-read']);

async function setupSession(ctx, part) {
  if (ready.has(part)) { ready.get(part).ctx = ctx; return; }
  const ses = session.fromPartition(part), entry = { ses, ctx };
  ready.set(part, entry);
  await route(ses, ctx.kind);
  ses.setUserAgent(chromeUA(), ctx.kind === 'tor' ? 'en-US,en' : 'de-DE,de,en-US,en');
  ses.setSpellCheckerLanguages(ctx.kind === 'tor' ? [] : ['de', 'en-US'].filter(l => ses.availableSpellCheckerLanguages.includes(l)));
  if (part !== ctx.web) return;
  // Die Sitzung überlebt ihr Fenster. Regeln fragen deshalb immer den aktuellen Kontext.
  const live = new Proxy({}, { get: (_, k) => { const v = entry.ctx[k]; return typeof v === 'function' ? v.bind(entry.ctx) : v; } });
  shields.attach(ses, live);
  ses.registerPreloadScript({ type: 'frame', id: 'priel-page', filePath: path.join(ROOT, 'src/main/page.cjs') });

  const kindOf = (perm, d) => (perm === 'media' ? [...(d.mediaTypes || [d.mediaType])].filter(Boolean).sort().join('+') || 'audio' : perm);
  ses.setPermissionRequestHandler((wc, perm, cb, d) => {
    const c = entry.ctx, host = hostname(d.requestingUrl || ''), top = hostname(wc?.getURL() || '');
    if (AUTO.has(perm)) return cb(true);
    if (!ASKED.has(perm) || !host || host !== top) return cb(false); // eingebettete fremde Seiten bekommen nichts
    const key = kindOf(perm, d), known = c.settings.perms[host]?.[key];
    if (known !== undefined) return cb(known);
    const id = randomUUID();
    c.asks.set(id, { cb, host, key });
    wc.once('did-navigate', () => { if (c.asks.delete(id)) { cb(false); c.send('permission', { id, gone: true }); } });
    c.send('permission', { id, tab: wc.id, host, key });
  });
  ses.setPermissionCheckHandler((_wc, perm, origin, d) => AUTO.has(perm) || entry.ctx.settings.perms[hostname(origin || '')]?.[kindOf(perm, d)] === true);
  ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (_e, item, wc) => startDownload(entry.ctx, item, wc));

  if (ctx.kind === 'normal') {
    ctx.ext = entry.ext = new Extensions(ses, path.join(profileDir(ctx.profile), 'extensions'), {
      createTab: d => new Promise((ok, no) => { const c = entry.ctx; const t = setTimeout(() => no(new Error('Tab nicht geöffnet')), 8000); c.nextTab = wc => { clearTimeout(t); ok([wc, c.win]); }; c.send('open-tab', d.url || 'about:blank', { focus: d.active !== false }); }),
      selectTab: wc => entry.ctx.send('select-tab', wc.id),
      removeTab: wc => entry.ctx.send('close-tab', wc.id),
      createWindow: async d => { entry.ctx.send('open-tab', [d.url].flat()[0], { focus: true }); return entry.ctx.win; },
    });
    await entry.ext.loadAll();
  }
}

async function openWindow(kind = 'normal', profile = 'main', url) {
  if (kind === 'normal') for (const c of windows.values()) if (c.kind === 'normal' && c.profile === profile) { c.win.restore(); c.win.focus(); if (url) c.send('open-tab', url, { focus: true }); return c; }
  const ctx = makeCtx(kind, profile);
  if (kind === 'normal') applyDns(ctx.settings.dns);
  await setupSession(ctx, ctx.web);
  await setupSession(ctx, ctx.priel);
  ctx.ext = ready.get(ctx.web).ext || null;
  if (kind === 'tor') tor.start().catch(e => tor.set('error', { error: e.message }));
  const ground = { normal: '#080a16', private: '#160a22', tor: '#0b1a12' }[kind];
  ctx.ground = ground;
  ctx.start = url;
  const win = ctx.win = new BrowserWindow({
    width: 1280, height: 832, minWidth: 760, minHeight: 520, show: false, backgroundColor: ground, title: 'Priel', ...(app.isPackaged ? {} : { icon: path.join(ROOT, 'build/icon.png') }),
    titleBarStyle: 'hidden', titleBarOverlay: { color: ground, symbolColor: '#c9cbe0', height: 43 },
    webPreferences: { preload: path.join(ROOT, 'src/main/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true },
  });
  const id = win.webContents.id;
  windows.set(id, ctx);
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('did-attach-webview', (_e, wc) => { rtc(wc); if (ctx.ext) ctx.ext.api.addTab(wc, win); const f = ctx.nextTab; ctx.nextTab = null; f?.(wc); });
  // 0xF060: Schließen über Fensterknopf, Alt+F4 oder Taskleiste. WM_CLOSE ohne das kommt von einem anderen Programm.
  let why = '';
  if (process.platform === 'win32') { win.hookWindowMessage(0x0112, w => { if ((w.readUInt32LE(0) & 0xfff0) === 0xf060) why = 'Fensterknopf, Alt+F4 oder Taskleiste'; }); win.hookWindowMessage(0x0010, () => { why ||= 'Nachricht von Windows oder einem anderen Programm'; }); win.hookWindowMessage(0x0011, () => { why = 'Windows wird beendet'; }); }
  win.on('close', () => note(`Fenster (${kind}) schließt: ${why || 'Fensterknopf oder Priel selbst'}`));
  win.webContents.on('render-process-gone', (_e, d) => { note(`Oberfläche abgestürzt: ${d.reason}`); if (d.reason !== 'clean-exit' && !win.isDestroyed()) win.webContents.reload(); });
  win.on('leave-full-screen', () => ctx.send('full', false));
  win.on('closed', async () => {
    windows.delete(id);
    if (ctx.temp) {
      if (kind === 'tor' && ![...windows.values()].some(c => c.kind === 'tor')) tor.stop();
      for (const i of ctx.items.values()) i.cancel();
      for (const p of [ctx.web, ctx.priel]) { const s = ready.get(p)?.ses; ready.delete(p); if (s) { await s.clearStorageData().catch(() => {}); await s.clearCache().catch(() => {}); } }
    }
  });
  win.loadURL('priel://app/src/ui/index.html');
  return ctx;
}

// ---------- Downloads ----------
const RISKY = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|cpl|jar|lnk|reg|iso|img|vhdx?|dll|url|chm|application|gadget|inf|msc|xll|docm|xlsm|pptm)$/i;
const saveDownloads = c => { if (!c.temp) writeJSON(path.join(profileDir(c.profile), 'downloads.json'), c.downloads.slice(0, 200)); };

function startDownload(c, item, wc) {
  const d = { id: randomUUID(), name: item.getFilename(), url: item.getURL().startsWith('data:') ? '' : item.getURL(), size: item.getTotalBytes(), got: 0, state: 'run', at: Date.now(), risky: RISKY.test(item.getFilename()) };
  if (c.settings.askDownload) item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), d.name) });
  else {
    const dir = app.getPath('downloads'), x = path.parse(path.basename(d.name) || 'Download');
    let p = path.join(dir, x.base);
    for (let n = 1; existsSync(p) || c.downloads.some(o => o.state === 'run' && o.path === p); n++) p = path.join(dir, `${x.name} (${n})${x.ext}`);
    item.setSavePath(p);
  }
  c.downloads.unshift(d); c.items.set(d.id, item);
  let t0 = Date.now(), b0 = 0;
  const push = () => c.send('download', d);
  item.on('updated', (_e, st) => {
    const now = Date.now(); d.got = item.getReceivedBytes(); d.size = item.getTotalBytes(); d.path = item.getSavePath();
    if (now - t0 > 900) { d.speed = (d.got - b0) / (now - t0) * 1000; t0 = now; b0 = d.got; }
    d.state = st === 'interrupted' ? 'stop' : item.isPaused() ? 'pause' : 'run';
    push();
  });
  item.once('done', async (_e, st) => {
    c.items.delete(d.id);
    d.path = item.getSavePath(); d.name = path.basename(d.path) || d.name; d.got = item.getReceivedBytes(); d.speed = 0; d.risky = RISKY.test(d.name);
    d.state = { completed: 'done', cancelled: 'cancel' }[st] || 'fail';
    // Herkunft "Internet" vermerken, damit Windows (SmartScreen, Office) die Datei prüft.
    if (d.state === 'done' && process.platform === 'win32') await writeFile(d.path + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {});
    if (d.state === 'cancel' && !d.path) c.downloads.splice(c.downloads.indexOf(d), 1);
    saveDownloads(c); push();
  });
  push();
}

// ---------- Netzwerk für die eigene Engine ----------
function httpRequest(ctx, { url, method = 'GET', headers = {}, body, page, credentials }) {
  if (hostname(url).endsWith('.onion') && ctx.kind !== 'tor') return Promise.reject(new Error('.onion-Adressen funktionieren nur im Tor-Fenster.'));
  return new Promise((resolve, reject) => {
    const req = net.request({ url, method, redirect: 'manual', session: session.fromPartition(ctx.priel), useSessionCookies: credentials === 'include' });
    let final = url;
    const timer = setTimeout(() => { reject(new Error('Zeitüberschreitung')); req.abort(); }, 30000);
    const fail = e => { clearTimeout(timer); reject(e instanceof Error ? e : new Error(String(e))); };
    req.setHeader('User-Agent', chromeUA() + ' Priel/' + app.getVersion());
    req.setHeader('Accept-Language', 'de-DE,de;q=0.9,en;q=0.7');
    for (const [k, v] of Object.entries(headers)) if (!/^(cookie|host|origin|referer|user-agent|content-length|connection|sec-.*|proxy-.*)$/i.test(k)) req.setHeader(k, String(v));
    try { if (page && /^https?:/.test(page) && new URL(page).origin !== new URL(url).origin && credentials !== 'include') req.setHeader('Origin', new URL(page).origin); } catch { /* ohne Origin senden */ }
    req.on('redirect', (_s, _m, to) => {
      if (!/^https?:/.test(to)) { req.abort(); fail('Umleitung auf unerlaubtes Schema'); return; }
      const hash = final.includes('#') && !to.includes('#') ? final.slice(final.indexOf('#')) : '';
      final = to + hash;
      req.followRedirect();
    });
    req.on('error', fail);
    req.on('response', res => {
      const chunks = [];
      let size = 0;
      res.on('data', c => { size += c.length; if (size > MAX_BODY) { req.abort(); fail('Antwort größer als 64 MB'); } else chunks.push(c); });
      res.on('error', fail);
      res.on('end', () => {
        clearTimeout(timer);
        const h = {};
        for (const [k, v] of Object.entries(res.headers)) if (k !== 'set-cookie') h[k] = Array.isArray(v) ? v.join(', ') : String(v);
        resolve({ url: final, status: res.statusCode, statusText: res.statusMessage || '', headers: h, body: Buffer.concat(chunks) });
      });
    });
    if (body != null) req.write(Buffer.from(String(body)));
    req.end();
  });
}

async function engineFetch(ctx, r) {
  const u = new URL(r.url);
  const local = (body, type) => ({ url: r.url, status: 200, statusText: 'OK', headers: { 'content-type': type }, body });
  if (u.protocol === 'http:' || u.protocol === 'https:') return httpRequest(ctx, r);
  if (u.protocol === 'data:') {
    const m = /^data:([^,]*?)(;base64)?,([^]*)$/i.exec(r.url);
    if (!m) throw new Error('Ungültige data:-URL');
    return local(m[2] ? Buffer.from(decodeURIComponent(m[3]), 'base64') : Buffer.from(decodeURIComponent(m[3])), m[1] || 'text/plain');
  }
  if (u.protocol === 'priel:') {
    const name = path.normalize(path.join(PAGES, u.host, u.pathname === '/' ? 'index.html' : u.pathname));
    if (!name.startsWith(PAGES + path.sep)) throw new Error('Nicht gefunden');
    return local(await readFile(name).catch(() => { throw new Error('Diese interne Seite gibt es nicht'); }), TYPES[path.extname(name)] || 'application/octet-stream');
  }
  if (u.protocol === 'file:') {
    const f = fileURLToPath(u);
    return local(await readFile(f), TYPES[path.extname(f).toLowerCase()] || (/\.(png|jpe?g|gif|webp|avif|ico)$/i.test(f) ? 'image/' + path.extname(f).slice(1).replace('jpg', 'jpeg') : 'text/plain'));
  }
  throw new Error('Schema wird nicht unterstützt: ' + u.protocol);
}

// ---------- Aufrufe aus der Oberfläche ----------
// Nur die eigene Oberfläche darf IPC benutzen, und jede nur mit ihrem eigenen Kontext.
const handle = (name, fn) => ipcMain.handle(name, (e, ...a) => {
  const ctx = windows.get(e.sender.id);
  if (!ctx || e.senderFrame !== e.sender.mainFrame || !e.senderFrame.url.startsWith('priel://app/')) throw new Error('Nicht erlaubt');
  return fn(ctx, ...a);
});
/** Fehler als Wert zurückgeben: ipcRenderer hängt sonst technische Präfixe an. */
const safe = fn => async (...a) => { try { return await fn(...a) ?? {}; } catch (e) { return { error: e.message }; } };
const guest = (ctx, id) => { const wc = webContents.fromId(id); return wc?.hostWebContents === ctx.win.webContents ? wc : null; };

handle('info', ctx => ({ kind: ctx.kind, web: ctx.web, profile: profiles.find(p => p.id === ctx.profile), start: ctx.start, version: app.getVersion(), chromium: process.versions.chrome, electron: process.versions.electron, settings: ctx.settings, tor: tor.status(), vpn: vpnStatus() }));
handle('fetch', safe((ctx, r) => engineFetch(ctx, r)));
handle('load:store', async ctx => { const d = await readFile(storePath(ctx.profile), 'utf8').then(JSON.parse).catch(() => ({})); return ctx.temp ? { bookmarks: d.bookmarks, dial: d.dial, settings: { ...d.settings, perms: {} } } : d; });
handle('save:store', (ctx, d) => { if (!ctx.temp && d && typeof d === 'object') return writeJSON(storePath(ctx.profile), d); });
handle('settings', (ctx, s) => { ctx.setSettings(s); if (ctx.kind === 'normal') applyDns(ctx.settings.dns); });
handle('allow', (ctx, what, url) => { ctx.allowed.add(what + ':' + hostname(url)); });
handle('nav-index', (ctx, id) => { const h = guest(ctx, id)?.navigationHistory; return h ? { i: h.getActiveIndex(), n: h.length() } : null; });
handle('active-tab', (ctx, id) => { const wc = guest(ctx, id); if (wc && ctx.ext) ctx.ext.api.selectTab(wc); });
handle('full', (ctx, on) => ctx.win.setFullScreen(!!on));
handle('window:private', ctx => { openWindow('private', ctx.profile); });
handle('window:tor', (ctx, url) => { openWindow('tor', ctx.profile, /^https?:\/\//.test(url || '') ? String(url) : undefined); });
handle('permission', (ctx, id, ok) => {
  const a = ctx.asks.get(id);
  if (!a) return;
  ctx.asks.delete(id);
  if (ok !== null) (ctx.settings.perms[a.host] ??= {})[a.key] = !!ok;
  a.cb(!!ok);
  return ctx.settings.perms;
});

handle('profiles', ctx => profiles.map(p => ({ ...p, current: p.id === ctx.profile, open: [...windows.values()].some(c => c.profile === p.id) })));
handle('profile:open', (_c, id) => { if (profiles.some(p => p.id === id)) openWindow('normal', id); });
handle('profile:add', async (_c, name) => { const p = { id: randomUUID().slice(0, 8), name: String(name).slice(0, 40) }; profiles.push(p); await saveProfiles(); openWindow('normal', p.id); });
handle('profile:rename', async (_c, id, name) => { const p = profiles.find(x => x.id === id); if (p) { p.name = String(name).slice(0, 40); await saveProfiles(); } });
handle('profile:remove', safe(async (_c, id) => {
  if (id === 'main' || !profiles.some(p => p.id === id)) throw new Error('Dieses Profil lässt sich nicht löschen.');
  if ([...windows.values()].some(c => c.profile === id)) throw new Error('Schließe zuerst die Fenster dieses Profils.');
  for (const p of ['persist:p-' + id, `persist:p-${id}-priel`]) { const s = session.fromPartition(p); await s.clearStorageData(); await s.clearCache(); }
  await rm(profileDir(id), { recursive: true, force: true });
  vaults.delete(id);
  profiles = profiles.filter(p => p.id !== id);
  await saveProfiles();
}));

handle('downloads', ctx => ctx.downloads);
handle('download:act', safe(async (ctx, id, act) => {
  const d = ctx.downloads.find(x => x.id === id), i = ctx.items.get(id);
  if (act === 'clear') { ctx.downloads = ctx.downloads.filter(x => ctx.items.has(x.id)); saveDownloads(ctx); return; }
  if (!d) return;
  if (act === 'pause') i?.pause();
  else if (act === 'resume') i?.resume();
  else if (act === 'cancel') i?.cancel();
  else if (act === 'drop') { if (!i) { ctx.downloads.splice(ctx.downloads.indexOf(d), 1); saveDownloads(ctx); } }
  else if (d.state === 'done') {
    if (!existsSync(d.path)) throw new Error('Die Datei wurde verschoben oder gelöscht.');
    if (act === 'show') shell.showItemInFolder(d.path);
    if (act === 'open') { const e = await shell.openPath(d.path); if (e) throw new Error(e); }
  }
}));

handle('ext:list', ctx => ctx.ext?.list() || []);
handle('ext:pick', safe(async (ctx, folder) => {
  if (!ctx.ext) throw new Error('Erweiterungen gibt es nur in normalen Fenstern.');
  const r = await dialog.showOpenDialog(ctx.win, folder ? { properties: ['openDirectory'], title: 'Ordner der Erweiterung wählen' } : { properties: ['openFile'], filters: [{ name: 'Erweiterungen', extensions: ['crx', 'zip'] }] });
  return r.canceled ? null : ctx.ext.inspect(r.filePaths[0]);
}));
for (const [n, m] of [['install', 'install'], ['discard', 'discard'], ['toggle', 'toggle'], ['remove', 'remove']]) handle('ext:' + n, safe(async (ctx, ...a) => { await ctx.ext?.[m](...a); ctx.send('ext'); }));
handle('ext:click', (ctx, id, tab, rect) => ctx.ext?.click(id, tab, rect));

const vpnFile = () => data('vpn', 'config.bin');
const vpnStatus = () => ({ ...vpn.status(), on: vpnConf.on, server: vpnConf.server || '' });
const saveVpn = () => writeJSON(data('vpn', 'state.json'), vpnConf);
async function vpnConnect() { await vpn.start(safeStorage.decryptString(await readFile(vpnFile()))); }
handle('vpn', () => vpnStatus());
handle('vpn:import', safe(async ctx => {
  const r = await dialog.showOpenDialog(ctx.win, { filters: [{ name: 'WireGuard-Datei', extensions: ['conf'] }], properties: ['openFile'] });
  if (r.canceled) return;
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows kann den Schlüssel gerade nicht verschlüsselt speichern.');
  const { config, server } = parseWireGuard(await readFile(r.filePaths[0], 'utf8'));
  await mkdir(data('vpn'), { recursive: true });
  await writeFile(vpnFile(), safeStorage.encryptString(config));
  vpnConf.server = server;
  await saveVpn();
  if (vpnConf.on) await vpnConnect();
}));
handle('vpn:on', safe(async () => { if (!vpnConf.server) throw new Error('Wähle zuerst eine WireGuard-Datei.'); vpnConf.on = true; await saveVpn(); await rerouteAll(); await vpnConnect(); }));
handle('vpn:off', safe(async () => { vpnConf.on = false; await saveVpn(); vpn.stop(); await rerouteAll(); }));
handle('vpn:remove', safe(async () => { vpnConf = { on: false }; vpn.stop(); await rerouteAll(); await rm(data('vpn'), { recursive: true, force: true }); vpn.set('off'); }));
handle('tor', () => tor.status());
handle('tor:restart', async () => { tor.stop(); await tor.start(); });
handle('shields:update', () => shields.refresh(true));
handle('tor:mode', async (_c, m) => { if (!['auto', 'on', 'off'].includes(m)) return; prefs.torBridge = tor.mode = m; await savePrefs(); const run = !!tor.child; tor.stop(); tor.bridge = false; if (m !== 'auto') await rm(data('tor', 'bridge'), { force: true }); if (run) await tor.start(); });

// ---------- Updates ----------
const savePrefs = () => writeJSON(data('prefs.json'), prefs);
handle('update', () => ({ ...updater.status(), auto: prefs.autoUpdate }));
handle('update:check', () => updater.check());
handle('update:auto', async (_c, on) => { prefs.autoUpdate = !!on; await savePrefs(); });
handle('update:install', async () => { if (updater.status().state !== 'ready') return; restartInto = true; app.quit(); });

// ---------- Passwörter ----------
const vault = ctx => { if (ctx.kind === 'tor') throw new Error('Tor-Fenster haben keinen Zugriff auf Passwörter.'); return vaultOf(ctx.profile); };
const changed = ctx => { for (const c of windows.values()) if (c.profile === ctx.profile) c.send('pw'); };
const pw = (name, fn, write) => handle('pw:' + name, safe(async (ctx, ...a) => { const v = vault(ctx); await v.ready; const r = await fn(v, ctx, ...a); if (write) changed(ctx); return r; }));
pw('status', v => v.status());
pw('list', v => ({ items: v.list() }));
pw('unlock', (v, _c, m) => v.unlock(String(m)), true);
pw('lock', v => v.lock());
pw('master', (v, _c, now, next) => v.setMaster(String(now || ''), String(next || '')), true);
pw('reveal', (v, _c, id) => ({ pass: v.get(id).pass }));
pw('copy', (v, _c, id) => {
  const p = v.get(id).pass;
  clipboard.writeText(p);
  setTimeout(() => { if (clipboard.readText() === p) clipboard.clear(); }, 30000);
});
pw('put', (v, _c, e) => v.put({ origin: originOf(/:\/\//.test(e.url) ? e.url : 'https://' + e.url), user: String(e.user), pass: String(e.pass) }), true);
pw('edit', (v, _c, id, e) => v.edit(id, { user: String(e.user), pass: String(e.pass || '') }), true);
pw('remove', (v, _c, id) => v.remove(id), true);
pw('generate', () => ({ pass: generate() }));
pw('import', async (v, ctx) => { v.need(); const r = await dialog.showOpenDialog(ctx.win, { filters: [{ name: 'Passwörter (CSV)', extensions: ['csv'] }], properties: ['openFile'] }); return r.canceled ? null : v.importCSV(await readFile(r.filePaths[0], 'utf8')); }, true);
pw('export', async (v, ctx) => { const text = v.exportCSV(), r = await dialog.showSaveDialog(ctx.win, { defaultPath: path.join(app.getPath('documents'), 'Priel-Passwoerter.csv') }); if (r.canceled) return null; await writeFile(r.filePath, text); return { done: true }; });
pw('leaks', v => v.leaks(async u => { const r = await net.fetch(u, { credentials: 'omit', headers: { 'Add-Padding': 'true' } }); if (!r.ok) throw new Error('Der Prüfdienst antwortet nicht.'); return r.text(); }));
/** Füllt nur das Feld, das gerade angeklickt wurde, und nur auf der Website, zu der der Eintrag gehört. */
pw('fill', async (v, ctx, tab, id) => {
  const f = ctx.fields.get(tab), wc = guest(ctx, tab);
  if (!f || !wc || f.frame !== wc.mainFrame || originOf(wc.mainFrame.url) !== f.origin) throw new Error('Die Seite hat sich geändert.');
  if (id === null) { const pass = generate(); f.frame.send('page:fill', { origin: f.origin, fresh: true, pass }); return; }
  const e = v.get(id);
  if (e.origin !== f.origin) throw new Error('Dieser Eintrag gehört zu einer anderen Website.');
  f.frame.send('page:fill', { origin: f.origin, user: e.user, pass: e.pass });
  if (!ctx.temp) await v.used(id);
});
pw('save', async (v, ctx, tab, what) => {
  const l = ctx.logins.get(tab);
  ctx.logins.delete(tab);
  if (!l) return;
  if (what === 'never') await v.never(l.origin); else if (what === 'save') await v.put(l);
}, true);

// Nachrichten aus Websites. Woher sie kommen, sagt Chromium und nicht die Seite.
const fromPage = (name, fn) => ipcMain.on('page:' + name, (e, v) => {
  const wc = e.sender, ctx = wc.getType() === 'webview' ? windows.get(wc.hostWebContents?.id) : null;
  if (!ctx || ctx.kind === 'tor' || !e.senderFrame || e.senderFrame !== wc.mainFrame) return;
  const origin = originOf(e.senderFrame.url);
  if (origin) fn(ctx, wc, origin, v, e.senderFrame);
});
ipcMain.on('page:init', (e, v) => {
  // returnValue antwortet sofort und darf deshalb nur einmal gesetzt werden.
  const wc = e.sender, ctx = ctxOfSession(wc.session);
  if (!ctx) { e.returnValue = null; return; }
  const h = v?.top ? String(v.host) : hostname(wc.getURL());
  const seed = ctx.shieldsFor(h).finger ? createHmac('sha256', ctx.secret).update(siteOf(h)).digest().readUInt32LE(0) || 1 : 0;
  e.returnValue = { seed, tor: ctx.kind === 'tor', pw: ctx.kind !== 'tor' && wc.getType() === 'webview' };
});
fromPage('field', async (ctx, wc, origin, r, frame) => {
  if (!r) { ctx.send('pw-field', wc.id, null); return; }
  const v = vaultOf(ctx.profile);
  await v.ready;
  const n = k => (Number.isFinite(r[k]) ? r[k] : 0), s = v.status();
  if (s.broken) return;
  const items = v.data ? v.data.items.filter(i => i.origin === origin).map(({ id, user }) => ({ id, user })) : [];
  if (!s.locked && !items.length && !r.fresh) { ctx.send('pw-field', wc.id, null); return; }
  ctx.fields.set(wc.id, { origin, frame });
  ctx.send('pw-field', wc.id, { x: n('x'), y: n('y'), w: n('w'), h: n('h'), fresh: !!r.fresh, locked: s.locked, items, host: hostname(origin) });
});
const LOGIN = 5 * 60e3;
fromPage('user', (ctx, wc, origin, user) => { ctx.names ??= new Map(); ctx.names.set(wc.id, { user: String(user).slice(0, 300), site: siteOf(hostname(origin)), at: Date.now() }); });
fromPage('login', (ctx, wc, origin, l) => {
  if (ctx.temp || !l || typeof l.pass !== 'string' || !l.pass || l.pass.length > 1000) return;
  const n = ctx.names?.get(wc.id), known = n && n.site === siteOf(hostname(origin)) && Date.now() - n.at < LOGIN ? n.user : '';
  ctx.logins.set(wc.id, { origin, user: String(l.user || known).slice(0, 300), pass: l.pass, at: Date.now() });
});
async function offerSave(ctx, wc) {
  const l = ctx.logins.get(wc.id), v = vaultOf(ctx.profile);
  if (!l || l.asked) return;
  if (Date.now() - l.at > 15000) { ctx.logins.delete(wc.id); return; }
  l.asked = true;
  await v.ready;
  const plan = v.data && safeStorage.isEncryptionAvailable() ? v.plan(l.origin, l.user, l.pass) : null;
  if (!plan) { ctx.logins.delete(wc.id); return; }
  ctx.send('pw-save', wc.id, { host: hostname(l.origin), user: l.user, update: plan === 'update' });
}
fromPage('login-done', (ctx, wc) => offerSave(ctx, wc));
handle('legal', (_c, name) => (/^[\w-]+\.(txt|md)$/.test(name) ? readFile(path.join(LEGAL, name), 'utf8') : ''));

handle('save-png', async (ctx, name, bytes) => {
  const r = await dialog.showSaveDialog(ctx.win, { defaultPath: path.join(app.getPath('pictures'), name), filters: [{ name: 'PNG-Bild', extensions: ['png'] }] });
  if (r.canceled) return false;
  await writeFile(r.filePath, Buffer.from(bytes));
  return true;
});
handle('open-file', async ctx => {
  const r = await dialog.showOpenDialog(ctx.win, { filters: [{ name: 'Webseiten', extensions: ['html', 'htm', 'svg', 'txt'] }], properties: ['openFile'] });
  return r.canceled ? null : pathToFileURL(r.filePaths[0]).href;
});
handle('bookmarks:import', async ctx => { const r = await dialog.showOpenDialog(ctx.win, { filters: [{ name: 'Lesezeichen', extensions: ['html', 'htm'] }], properties: ['openFile'] }); return r.canceled ? null : readFile(r.filePaths[0], 'utf8'); });
handle('bookmarks:export', async (ctx, html) => { const r = await dialog.showSaveDialog(ctx.win, { defaultPath: path.join(app.getPath('documents'), 'Priel-Lesezeichen.html') }); if (!r.canceled) await writeFile(r.filePath, String(html)); return !r.canceled; });
handle('clear-data', async (ctx, what) => {
  for (const p of [ctx.web, ctx.priel]) {
    const s = session.fromPartition(p);
    if (what.cookies) await s.clearStorageData();
    if (what.cache) { await s.clearCache(); await s.clearCodeCaches({}); await s.clearHostResolverCache(); }
  }
  if (what.downloads) { ctx.downloads = ctx.downloads.filter(x => ctx.items.has(x.id)); saveDownloads(ctx); }
});
handle('cookies:get', async (ctx, url) => (await session.fromPartition(ctx.priel).cookies.get({ url })).filter(c => !c.httpOnly).map(c => [c.name, c.value]));
handle('cookies:set', async (ctx, url, text) => {
  const [pair, ...attrs] = String(text).split(';');
  const k = pair.indexOf('=');
  const a = Object.fromEntries(attrs.map(x => { const i = x.indexOf('='); return i < 0 ? [x.trim().toLowerCase(), true] : [x.slice(0, i).trim().toLowerCase(), x.slice(i + 1).trim()]; }));
  const c = { url, name: pair.slice(0, Math.max(0, k)).trim(), value: pair.slice(k + 1).trim(), secure: !!a.secure };
  if (typeof a.path === 'string' && a.path[0] === '/') c.path = a.path;
  if (typeof a.domain === 'string') c.domain = a.domain; // Chromium prüft, ob die Domain zur Adresse passt
  if (a['max-age'] !== undefined) c.expirationDate = Date.now() / 1000 + (parseInt(a['max-age']) || 0);
  else if (Date.parse(a.expires)) c.expirationDate = Date.parse(a.expires) / 1000;
  const ss = { lax: 'lax', strict: 'strict', none: 'no_restriction' }[String(a.samesite).toLowerCase()];
  if (ss) c.sameSite = ss;
  await session.fromPartition(ctx.priel).cookies.set(c).catch(() => {}); // abgelehnte Cookies verwirft auch ein normaler Browser still
});

// ---------- Chromium-Tabs (webview) ----------
const SHORTCUT = /^(t|w|l|r|d|h|j|n|p|f|tab|f5|f11|f12|0|\+|-|=|i|b|,)$/;
const WEB = /^(https?:|about:blank|chrome-extension:)/;

function contextMenu(ctx, wc, p) {
  const open = (label, url, o) => ({ label, click: () => ctx.send('open-tab', url, o) });
  const web = u => /^https?:/.test(u);
  const items = [
    ...p.dictionarySuggestions.slice(0, 5).map(w => ({ label: w, click: () => wc.replaceMisspelling(w) })), { type: 'separator' },
    ...(web(p.linkURL) ? [open('Link in neuem Tab öffnen', p.linkURL), { label: 'Link in privatem Fenster öffnen', click: () => openWindow('private', ctx.profile, p.linkURL) }, { label: 'Linkadresse kopieren', click: () => clipboard.writeText(p.linkURL) }, { label: 'Link speichern', click: () => wc.downloadURL(p.linkURL) }] : []), { type: 'separator' },
    ...(p.mediaType === 'image' ? [{ label: 'Bild speichern', click: () => wc.downloadURL(p.srcURL) }, { label: 'Bild kopieren', click: () => wc.copyImageAt(p.x, p.y) }, ...(web(p.srcURL) ? [open('Bild in neuem Tab öffnen', p.srcURL)] : [])] : []), { type: 'separator' },
    ...(p.isEditable ? [{ label: 'Ausschneiden', role: 'cut', enabled: p.editFlags.canCut }, { label: 'Kopieren', role: 'copy', enabled: p.editFlags.canCopy }, { label: 'Einfügen', role: 'paste', enabled: p.editFlags.canPaste }] : p.selectionText ? [{ label: 'Kopieren', role: 'copy' }, { label: 'Im Web suchen', click: () => ctx.send('open-tab', '?' + p.selectionText.trim().slice(0, 300), { focus: true }) }] : []), { type: 'separator' },
    { label: 'Zurück', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() }, { label: 'Neu laden', click: () => wc.reload() }, { label: 'Drucken', click: () => wc.print() }, { type: 'separator' },
    { label: 'Element untersuchen', click: () => wc.inspectElement(p.x, p.y) },
  ];
  const m = Menu.buildFromTemplate(items);
  if (ctx.ext) for (const i of ctx.ext.api.getContextMenuItems(wc, p)) m.append(i);
  m.popup({ window: ctx.win });
}

app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (ev, prefs, params) => {
    const ctx = windows.get(wc.id);
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, spellcheck: ctx?.kind !== 'tor' });
    // Mit Sandbox bedeutet das nur: page.cjs läuft auch in eingebetteten Seiten. Node bekommen sie nicht.
    prefs.nodeIntegrationInSubFrames = true;
    if (!ctx || params.partition !== ctx.web || !WEB.test(params.src)) ev.preventDefault();
  });
  if (wc.getType() !== 'webview' && wc.getType() !== 'window') return;
  const ctx = () => (wc.getType() === 'webview' ? windows.get(wc.hostWebContents?.id) : ctxOfSession(wc.session));
  rtc(wc);
  wc.setWindowOpenHandler(({ url, disposition, features }) => {
    const c = ctx();
    if (!c || !WEB.test(url)) return { action: 'deny' };
    // Anmeldefenster ("Mit … anmelden") brauchen die Verbindung zur öffnenden Seite.
    if (disposition === 'new-window' && features) return { action: 'allow', overrideBrowserWindowOptions: { parent: c.win, autoHideMenuBar: true, width: 520, height: 680, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, webviewTag: false } } };
    c.send('open-tab', url, { focus: disposition === 'foreground-tab' });
    return { action: 'deny' };
  });
  wc.on('did-create-window', w => {
    // Der Titel zeigt immer den echten Host, damit sich kein Fenster als andere Website ausgibt.
    const title = () => w.setTitle(`${hostname(w.webContents.getURL())} – ${w.webContents.getTitle()}`);
    w.on('page-title-updated', e => { e.preventDefault(); title(); });
    w.webContents.on('did-navigate', title);
  });
  if (wc.getType() !== 'webview') return;
  const guard = e => { if (!WEB.test(e.url)) e.preventDefault(); };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', guard);
  wc.on('did-start-navigation', e => { if (!e.isMainFrame || e.isSameDocument) return; const n = ctx()?.counts; clearTimeout(n?.get(wc.id)?.timer); n?.delete(wc.id); });
  wc.on('did-navigate', () => { const c = ctx(); if (!c) return; c.fields.delete(wc.id); c.send('pw-field', wc.id, null); offerSave(c, wc); shields.cosmetics(wc, c); });
  wc.on('render-process-gone', (_ev, d) => note('Seite abgestürzt: ' + d.reason));
  const tab = wc.id;
  wc.once('destroyed', () => { for (const c of windows.values()) for (const m of [c.fields, c.logins, c.names, c.counts]) m?.delete(tab); });
  wc.on('dom-ready', () => { const c = ctx(); if (!c) return; shields.cosmetics(wc, c, true); setTimeout(() => { if (!wc.isDestroyed()) shields.cosmetics(wc, c, true); }, 2500); });
  wc.on('context-menu', (_ev, p) => { const c = ctx(); if (c) contextMenu(c, wc, p); });
  wc.on('enter-html-full-screen', () => { const c = ctx(); if (c) { c.win.setFullScreen(true); c.send('full', true); } });
  wc.on('leave-html-full-screen', () => { const c = ctx(); if (c) { c.win.setFullScreen(false); c.send('full', false); } });
  wc.on('before-input-event', (e, i) => {
    const key = i.key.toLowerCase();
    const alt = i.alt && !i.control && (key === 'arrowleft' || key === 'arrowright');
    if (i.type !== 'keyDown' || !(alt || ((i.control || /^f\d+$/.test(key)) && SHORTCUT.test(key) && !(i.control && i.alt)))) return;
    e.preventDefault();
    ctx()?.send('shortcut', { key: i.key, ctrlKey: i.control, shiftKey: i.shift, altKey: i.alt });
  });
});

// ---------- Start ----------
const urlArg = argv => argv.slice(1).find(a => /^https?:\/\//i.test(a) && URL.canParse(a));
async function start() {
  Menu.setApplicationMenu(null);
  protocol.handle('priel', serveApp);
  profiles = readJSON(data('profiles.json'), [{ id: 'main', name: 'Hauptprofil' }]);
  shields = new Shields(path.join(VENDOR, 'filters'), data('filters'));
  prefs = { ...prefs, ...readJSON(data('prefs.json'), {}) };
  note(`Start ${app.getVersion()}, Chromium ${process.versions.chrome}`);
  tor = new Tor(path.join(VENDOR, 'tor/tor.exe'), data('tor'));
  vpn = new Vpn(path.join(VENDOR, 'wireproxy.exe'), data('vpn'));
  vpnConf = readJSON(data('vpn', 'state.json'), { on: false });
  tor.mode = prefs.torBridge;
  updater = new Updater({ ...UPDATE, version: app.getVersion(), dir: data('update'), fetch: (u, o) => net.fetch(u, o), run: (exe, args) => spawn(exe, args, { detached: true, stdio: 'ignore' }).unref() });
  const all = (n, v) => { for (const c of windows.values()) c.send(n, v); };
  tor.on('change', s => all('tor', s));
  vpn.on('change', () => all('vpn', vpnStatus()));
  await shields.load();
  await route(session.defaultSession, 'normal');
  if (vpnConf.on) vpnConnect().catch(e => vpn.set('error', { error: e.message }));
  await openWindow('normal', 'main', urlArg(process.argv));
  const upd = () => shields.refresh().catch(() => {});
  setTimeout(upd, 8000);
  setInterval(upd, 6 * 36e5);
  updater.on('change', s => all('update', { ...s, auto: prefs.autoUpdate }));
  const look = () => { if (prefs.autoUpdate && app.isPackaged) updater.check(); };
  setTimeout(look, 15000);
  setInterval(look, 4 * 36e5);
}
let restartInto = false, leaving = false;
if (first) {
  app.whenReady().then(start).catch(e => { dialog.showErrorBox('Priel konnte nicht starten', e.stack || String(e)); app.exit(1); });
  app.on('second-instance', (_e, argv) => openWindow('normal', 'main', urlArg(argv)));
  app.on('window-all-closed', () => app.quit());
  app.on('child-process-gone', (_e, d) => { if (d.reason !== 'clean-exit') note(`Hilfsprozess ${d.type} beendet: ${d.reason}`); });
  app.on('will-quit', e => {
    tor?.stop(); vpn?.stop();
    if (leaving || updater?.status().state !== 'ready' || !(restartInto || prefs.autoUpdate)) return;
    // Der Installer startet erst, wenn alle Fenster zu sind, und ersetzt dann das Programm.
    e.preventDefault(); leaving = true;
    updater.install(restartInto).catch(() => {}).finally(() => app.quit());
  });
}
