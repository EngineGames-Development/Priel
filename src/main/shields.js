// Schutz: Werbe- und Trackerblocker, Schadseitenliste, HTTPS zuerst, Drittanbieter-Cookies, GPC.
import { net } from 'electron';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { FiltersEngine, Request } from '@ghostery/adblocker';
import { getDomain } from 'tldts-experimental';
import { hasHost } from './lists.js';

const LISTS = {
  easylist: ['https://easylist.to/easylist/easylist.txt', 'ads'],
  easylistgermany: ['https://easylist.to/easylistgermany/easylistgermany.txt', 'ads'],
  easyprivacy: ['https://easylist.to/easylist/easyprivacy.txt', 'trackers'],
};
const MALWARE = 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt';
const PHISHING = 'https://phish.co.za/latest/phishing-domains-ACTIVE.txt';
const DAY = 864e5;
/** Listen übersetzen dauert Sekunden und darf deshalb nie im Hauptprozess laufen. */
const compile = data => new Promise((ok, no) => { const w = new Worker(new URL('./lists-worker.js', import.meta.url), { workerData: data }); w.once('message', ok).once('error', no).once('exit', c => no(new Error('Listen-Thread beendet: ' + c))); });

export const DEFAULT_SHIELDS = { ads: true, trackers: true, malware: true, https: true, cookies: true, gpc: true, finger: true };
export const hostname = u => { try { return new URL(u).hostname; } catch { return ''; } };
export const bare = h => h.replace(/^www\./, '');
export const siteOf = h => getDomain(h) || h;
const isLocal = h => /^(localhost|.*\.localhost|.*\.local|\[.*\]|\d+(\.\d+){3})$/.test(h) || !h.includes('.');

export class Shields {
  engines = {};
  hosts = new Set();
  urls = new Set();
  updated = 0;
  phish = new Float64Array(0);

  constructor(bundled, dir) { this.bundled = bundled; this.dir = dir; }

  async load() {
    await mkdir(this.dir, { recursive: true });
    await Promise.all([...['ads', 'trackers'].map(k => this.build(k)), this.loadMalware(), this.loadPhishing()]);
  }

  /** Neuere Datei gewinnt: heruntergeladene Liste oder die mitgelieferte. */
  async text(name) {
    return readFile(path.join(this.dir, name + '.txt'), 'utf8').catch(() => readFile(path.join(this.bundled, name + '.txt'), 'utf8'));
  }

  async build(kind, fresh = false) {
    const cache = path.join(this.dir, kind + '.engine');
    if (!fresh) for (const f of [cache, path.join(this.bundled, kind + '.engine')]) try { this.engines[kind] = FiltersEngine.deserialize(new Uint8Array(await readFile(f))); return; } catch { /* nächste Quelle */ }
    const names = Object.keys(LISTS).filter(n => LISTS[n][1] === kind);
    const bytes = await compile({ job: 'engine', texts: await Promise.all(names.map(n => this.text(n))), cosmetic: kind === 'ads' });
    this.engines[kind] = FiltersEngine.deserialize(bytes);
    await writeFile(cache, bytes);
  }

  async loadMalware() {
    const hosts = new Set(), urls = new Set();
    for (const l of (await this.text('urlhaus')).split(/\r?\n/)) {
      if (!l || l[0] === '!' || l[0] === '#') continue;
      if (l.includes('/')) urls.add(l.replace(/^https?:\/\//, '')); else hosts.add(l);
    }
    this.hosts = hosts; this.urls = urls;
  }

  async loadPhishing() {
    const b = await readFile(path.join(this.dir, 'phishing.bin')).catch(() => readFile(path.join(this.bundled, 'phishing.bin'))).catch(() => null);
    if (b && b.length % 8 === 0) this.phish = new Float64Array(Uint8Array.from(b).buffer);
  }
  /** Der Dienst ist kostenlos und sperrt häufige Abrufe: höchstens alle 3 Tage, nach einem Versuch frühestens am nächsten Tag. */
  async phishingDue(old) {
    const f = path.join(this.dir, 'phishing.versuch');
    const tried = await stat(f).then(s => s.mtimeMs, () => 0);
    if (Date.now() - tried < DAY || !(await old('phishing', 3 * DAY, '.bin'))) return false;
    await writeFile(f, '');
    return true;
  }
  async fetchPhishing() {
    const r = await net.fetch(PHISHING, { credentials: 'omit' }), t = await r.text();
    if (!r.ok || t.length < 1e6 || /<html/i.test(t.slice(0, 500))) throw new Error('Liste unbrauchbar: phishing');
    await writeFile(path.join(this.dir, 'phishing.bin'), await compile({ job: 'hosts', texts: [t] }));
    await this.loadPhishing();
  }

  /** Lädt Listen nach, die zu alt sind. Fehlt das Netz, gilt der letzte Stand weiter. */
  async refresh(force = false) {
    const old = async (n, max, ext = '.txt') => force || Date.now() - (await stat(path.join(this.dir, n + ext)).catch(() => stat(path.join(this.bundled, n + ext))).then(s => s.mtimeMs, () => 0)) > max;
    const fetchList = async (n, url, mark) => {
      const r = await net.fetch(url, { credentials: 'omit' });
      const t = await r.text();
      if (!r.ok || !t.slice(0, 2000).includes(mark) || t.length < 10000) throw new Error('Liste unbrauchbar: ' + n);
      await writeFile(path.join(this.dir, n + '.txt'), t);
    };
    const kinds = new Set();
    const res = await Promise.allSettled([
      ...Object.entries(LISTS).map(async ([n, [url, kind]]) => { if (await old(n, 3 * DAY)) { await fetchList(n, url, '[Adblock Plus'); kinds.add(kind); } }),
      (async () => { if (await old('urlhaus', DAY / 2)) { await fetchList('urlhaus', MALWARE, '# Title:'); await this.loadMalware(); } })(),
      this.phishingDue(old).then(due => due && this.fetchPhishing()),
    ]);
    for (const k of kinds) await this.build(k, true);
    if (res.every(r => r.status === 'fulfilled')) this.updated = Date.now();
    return res.every(r => r.status === 'fulfilled');
  }

  isMalware(url) {
    const u = URL.parse(url);
    if (!u) return false;
    return this.hosts.has(u.hostname) || this.urls.has(url.replace(/^https?:\/\//, '').split('#')[0]);
  }

  isPhishing(url) { const h = hostname(url); return !!h && (hasHost(this.phish, h) || hasHost(this.phish, bare(h))); }

  /** settings: Schutzeinstellungen des Profils; Ergebnis: null, 'ads', 'trackers' oder 'malware'. */
  match(url, type, source, settings) {
    if (settings.malware && this.isMalware(url)) return 'malware';
    if (type === 'mainFrame') return null;
    let req = null;
    for (const k of ['ads', 'trackers']) {
      if (!settings[k] || !this.engines[k]) continue;
      req ??= Request.fromRawDetails({ url, type, sourceUrl: source });
      const m = this.engines[k].match(req);
      if (m.match) return k;
    }
    return null;
  }

  styles(url, dom) {
    const h = hostname(url);
    const r = this.engines.ads?.getCosmeticsFilters({ url, hostname: h, domain: getDomain(h), ...(dom ? { ...dom, getBaseRules: false, getRulesFromHostname: false } : { getBaseRules: true, getRulesFromDOM: false }), getInjectionRules: false, getExtendedRules: false });
    return r?.active === false ? '' : r?.styles || '';
  }

  /** Hängt alle Netzwerkregeln an eine Sitzung. ctx liefert die aktuellen Einstellungen. */
  attach(ses, ctx) {
    const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
    const topOf = d => (d.resourceType === 'mainFrame' ? d.url : d.webContents && !d.webContents.isDestroyed() && d.webContents.getURL() || d.referrer || '');
    const on = d => ctx.shieldsFor(hostname(topOf(d)));
    const third = d => { const t = topOf(d); return /^https?:/.test(t) && d.resourceType !== 'mainFrame' && siteOf(hostname(t)) !== siteOf(hostname(d.url)); };

    ses.webRequest.onBeforeRequest(filter, (d, cb) => {
      try {
        const s = on(d), h = hostname(d.url);
        if (h.endsWith('.onion') && ctx.kind !== 'tor') return cb({ cancel: true }); // sonst sieht der DNS-Anbieter die Adresse
        if (d.resourceType === 'mainFrame') {
          if (s.malware && !ctx.allowed.has('malware:' + h) && this.isMalware(d.url)) { ctx.blockedPage?.(d.webContents, d.url); return cb({ cancel: true }); }
          if (s.malware && !ctx.allowed.has('malware:' + h) && this.isPhishing(d.url)) { ctx.blockedPage?.(d.webContents, d.url, true); return cb({ cancel: true }); }
          if (s.https && d.url.startsWith('http:') && !isLocal(h) && !h.endsWith('.onion') && !ctx.allowed.has('http:' + h)) return cb({ redirectURL: 'https:' + d.url.slice(5) });
          return cb({});
        }
        const top = topOf(d);
        if (!/^https?:/.test(top)) return cb({});
        const why = this.match(d.url, d.resourceType, top, s);
        if (why) { ctx.count?.(d.webContents, why, h); return cb({ cancel: true }); }
        cb({});
      } catch (e) { console.error('Filterfehler', e.message); cb({}); }
    });
    ses.webRequest.onBeforeSendHeaders(filter, (d, cb) => {
      const s = on(d), headers = d.requestHeaders;
      if (s.gpc) { headers['Sec-GPC'] = '1'; headers.DNT = '1'; }
      if (s.cookies && third(d)) for (const k in headers) if (k.toLowerCase() === 'cookie') delete headers[k];
      cb({ requestHeaders: headers });
    });
    ses.webRequest.onHeadersReceived(filter, (d, cb) => {
      if (!on(d).cookies || !third(d)) return cb({});
      const headers = { ...d.responseHeaders };
      for (const k in headers) if (k.toLowerCase() === 'set-cookie') delete headers[k];
      cb({ responseHeaders: headers });
    });
  }

  /** Blendet leere Werbeflächen aus, zuerst mit den Regeln der Website, danach passend zum Inhalt. */
  async cosmetics(wc, ctx, dom) {
    const url = wc.getURL();
    if (!/^https?:/.test(url) || !ctx.shieldsFor(hostname(url)).ads) return;
    try {
      let found = null;
      if (dom) {
        found = await wc.executeJavaScriptInIsolatedWorld(977, [{ code: `(()=>{const c=new Set,i=new Set;for(const e of document.querySelectorAll('[class],[id]')){for(const x of e.classList)c.add(x);if(e.id)i.add(e.id)}return{classes:[...c].slice(0,8000),ids:[...i].slice(0,4000),hrefs:[...new Set([...document.querySelectorAll('a[href]')].map(a=>a.href))].slice(0,2000)}})()` }]);
        if (wc.isDestroyed() || wc.getURL() !== url) return;
      }
      const css = this.styles(url, found);
      if (css) await wc.insertCSS(css, { cssOrigin: 'user' });
    } catch { /* Seite wurde inzwischen verlassen */ }
  }
}
