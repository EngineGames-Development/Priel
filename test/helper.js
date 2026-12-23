import { Page } from '../src/engine/page.js';

// Feste Schriftmetrik: jedes Zeichen ist halb so breit wie die Schriftgröße.
const size = f => parseFloat(/([\d.]+)px/.exec(f)[1]);
export const measure = { width: (f, t) => t.length * size(f) / 2, metrics: f => ({ asc: size(f) * 0.8, desc: size(f) * 0.2 }) };

export function makePage(files = {}, over = {}) {
  const calls = [];
  const stores = new Map();
  const page = new Page({
    measure, requestFrame: f => setTimeout(f, 0), onUpdate() {}, userAgent: 'Test',
    fetch: async r => {
      calls.push(r);
      const f = files[r.url];
      if (f === undefined) throw new Error('nicht gefunden');
      const o = typeof f === 'string' ? { body: f } : f;
      return { url: o.url || r.url, status: o.status || 200, statusText: 'OK', headers: { 'content-type': 'text/html', ...o.headers }, body: new TextEncoder().encode(o.body) };
    },
    loadImage: async () => ({ width: 40, height: 20 }),
    navigate: (url, o) => calls.push({ navigate: url, ...o }), openTab: url => calls.push({ tab: url }), setURL: u => calls.push({ setURL: u }), go() {}, dialog() {},
    select: (o, done) => done(1), storage: o => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o); }, ...over,
  });
  page.calls = calls;
  return page;
}

export async function render(html, files, url = 'https://test.example/') {
  const p = makePage(files);
  await p.load(url, { html });
  p.flush();
  return p;
}

export const box = (p, id) => { const r = p.rect(p.doc.byId(id)); return r && [r.x, r.y, r.w, r.h].map(v => Math.round(v * 100) / 100); };
