// Lädt echte Webseiten in der eigenen Engine (ohne Fenster) und zeigt, woran sie scheitern.
//   npm run sites                    alle Seiten der Liste
//   npm run sites -- react.dev …     nur diese
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LIST = ['react.dev', 'vuejs.org', 'svelte.dev', 'angular.dev', 'lit.dev', 'developer.mozilla.org/en-US/', 'github.com/nodejs/node', 'en.wikipedia.org/wiki/Browser_engine',
  'www.tagesschau.de', 'www.heise.de', 'www.bbc.com', 'stackoverflow.com/questions', 'todomvc.com/examples/react/dist/', 'todomvc.com/examples/vue/dist/', 'todomvc.com/examples/lit/dist/', 'todomvc.com/examples/svelte/dist/', 'todomvc.com/examples/preact/dist/', 'todomvc.com/examples/angular/dist/browser/', 'todomvc.com/examples/jquery/dist/', 'todomvc.com/examples/web-components/dist/',
  'web.dev', 'www.npmjs.com/package/react', 'www.chartjs.org/docs/latest/samples/bar/vertical.html', 'd3js.org', 'getbootstrap.com', 'tailwindcss.com', 'nextjs.org', 'nodejs.org/en', 'www.reddit.com', 'duckduckgo.com/?q=priel'];

if (process.argv[2] === '--one') {
  const { Page } = await import('../src/engine/page.js');
  const url = process.argv[3], size = f => parseFloat(/([\d.]+)px/.exec(f)[1]);
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 Priel/0.1';
  const page = new Page({
    measure: { width: (f, t) => t.length * size(f) * 0.5, metrics: f => ({ asc: size(f) * 0.9, desc: size(f) * 0.22 }) },
    requestFrame: f => setTimeout(f, 16), onUpdate() {}, userAgent: UA,
    fetch: async r => {
      const x = await fetch(r.url, { method: r.method, body: r.body ?? undefined, headers: { 'user-agent': UA, 'accept-language': 'en', accept: '*/*', ...(new URL(r.url).origin !== new URL(r.page).origin ? { origin: new URL(r.page).origin } : {}), ...r.headers }, signal: AbortSignal.timeout(40000) });
      return { url: x.url, status: x.status, statusText: x.statusText, headers: Object.fromEntries(x.headers), body: new Uint8Array(await x.arrayBuffer()) };
    },
    loadImage: async () => ({ width: 40, height: 20 }), navigate: (u) => { page.log('info', 'NAVIGATION ' + u); }, openTab() {}, setURL() {}, go() {}, dialog() {}, select() {}, storage: () => store,
  });
  const store = new Map();
  let loaded = false;
  page.load(url).then(() => { loaded = true; }, e => page.log('error', 'LADEN: ' + e.stack));
  const end = Date.now() + 28000;
  while (Date.now() < end && !loaded) await new Promise(r => setTimeout(r, 200));
  await new Promise(r => setTimeout(r, 3000));
  page.flush();
  const text = page.list.ops.reduce((n, o) => n + (o.op === 'text' ? o.text.length : 0), 0);
  const errs = new Map();
  for (const c of page.console) if (c.level === 'error') { const k = c.text.split('\n').slice(0, 3).join(' | ').slice(0, 330); errs.set(k, (errs.get(k) || 0) + 1); }
  console.log(JSON.stringify({ url, loaded, status: page.status, text, dom: [...page.doc?.elements() || []].length, height: Math.round(page.docSize.height), script: Math.round(page.metrics.script || 0), missing: page.missing(), errs: [...errs] }));
  process.exit(0);
}

const urls = (process.argv.length > 2 ? process.argv.slice(2) : LIST).map(u => /^https?:/.test(u) ? u : 'https://' + u);
const only = process.argv.length > 2, rows = [];
await Promise.all([0, 1, 2, 3, 4].map(async () => {
  while (urls.length) {
    const u = urls.shift();
    const out = await new Promise(r => { const p = spawn(process.execPath, [fileURLToPath(import.meta.url), '--one', u]); let s = '', e = ''; p.stdout.on('data', d => s += d); p.stderr.on('data', d => e += d); const k = setTimeout(() => p.kill(), 70000); p.on('close', () => { clearTimeout(k); r(s || JSON.stringify({ url: u, errs: [['ABSTURZ ' + e.slice(-600), 1]] })); }); });
    const r = JSON.parse(out); rows.push(r);
    console.log(`\n${r.errs.length ? '✗' : '✓'} ${r.url}  HTTP ${r.status}  Text ${r.text}  Elemente ${r.dom}  Höhe ${r.height}  Skript ${r.script} ms${r.loaded ? '' : '  NICHT FERTIG'}${r.missing?.length ? '  fehlt: ' + r.missing.join(', ') : ''}`);
    for (const [t, n] of r.errs.slice(0, only ? 40 : 6)) console.log(`   ${n}× ${t}`);
  }
}));
console.log(`\n${rows.filter(r => !r.errs.length).length} von ${rows.length} Seiten ohne Fehler, ${rows.reduce((n, r) => n + (r.text || 0), 0)} Zeichen Text`);
