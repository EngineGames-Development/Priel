// Persistente Daten des Profils: Lesezeichen, Verlauf, Schnellwahl, Einstellungen, localStorage der eigenen Engine.
export const info = await native.info();

const DEFAULTS = {
  bookmarks: [
    { url: 'https://de.wikipedia.org/', title: 'Wikipedia', pinned: true },
    { url: 'https://news.ycombinator.com/', title: 'Hacker News', pinned: true },
  ],
  dial: [
    { url: 'https://de.wikipedia.org/', title: 'Wikipedia' },
    { url: 'https://www.youtube.com/', title: 'YouTube' },
    { url: 'https://www.reddit.com/', title: 'Reddit' },
    { url: 'https://www.twitch.tv/', title: 'Twitch' },
    { url: 'https://github.com/', title: 'GitHub' },
    { url: 'https://news.ycombinator.com/', title: 'Hacker News' },
    { url: 'https://www.openstreetmap.org/', title: 'OpenStreetMap' },
  ],
  history: [], icons: {}, local: {}, tabs: [],
  settings: { v: 2, search: 'ddg', restore: false, labs: false, askDownload: false, dns: 'auto', shields: info.settings.shields, sites: {}, perms: {}, hosts: {} },
};

export const store = structuredClone(DEFAULTS);
let timer = null;
const maps = new Map();

export async function loadStore() {
  const d = await native.loadStore();
  if (d.settings && d.settings.v !== 2) { // Version 1: die eigene Engine war Standard
    delete d.settings;
    for (const k of ['bookmarks', 'dial']) d[k] = d[k]?.filter(b => !b.url.startsWith('priel://demo'));
  }
  for (const k in DEFAULTS) if (d[k] && typeof d[k] === typeof DEFAULTS[k]) store[k] = d[k];
  store.settings = { ...DEFAULTS.settings, ...store.settings, shields: { ...DEFAULTS.settings.shields, ...store.settings.shields } };
}

export function save() {
  if (info.kind !== 'normal') return;
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}
export function flush() {
  if (info.kind !== 'normal') return;
  clearTimeout(timer);
  for (const [o, m] of maps) { if (m.size) store.local[o] = Object.fromEntries(m); else delete store.local[o]; }
  return native.saveStore(store);
}
/** Einstellungen wirken sofort im Hauptprozess, gespeichert wird gesammelt. */
export function applySettings() { native.settings(store.settings); save(); }

export function localStorageOf(origin) {
  if (!maps.has(origin)) maps.set(origin, new Map(Object.entries(store.local[origin] || {})));
  return maps.get(origin);
}

export function clearSiteData() { maps.forEach(m => m.clear()); maps.clear(); store.local = {}; save(); }

export function visit(url, title) {
  if (info.kind !== 'normal' || !/^(https?|file):/.test(url)) return;
  const h = store.history;
  if (h[0]?.url === url) { h[0].title = title || h[0].title; h[0].at = Date.now(); } else h.unshift({ url, title: title || url, at: Date.now() });
  if (h.length > 5000) h.length = 5000;
  save();
}

export const bookmarkOf = url => store.bookmarks.find(b => b.url === url);

export const SEARCH = {
  ddg: ['DuckDuckGo', 'https://duckduckgo.com/?q='], brave: ['Brave Search', 'https://search.brave.com/search?q='], startpage: ['Startpage', 'https://www.startpage.com/sp/search?query='],
  ecosia: ['Ecosia', 'https://www.ecosia.org/search?q='], google: ['Google', 'https://www.google.com/search?q='], bing: ['Bing', 'https://www.bing.com/search?q='],
};
export const searchURL = q => (info.kind === 'tor' ? 'https://html.duckduckgo.com/html/?q=' : (SEARCH[store.settings.search] || SEARCH.ddg)[1]) + encodeURIComponent(q);
