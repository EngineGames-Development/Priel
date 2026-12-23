import test from 'node:test';
import assert from 'node:assert/strict';
import { render, makePage, box } from './helper.js';
import { mayFrame } from '../src/engine/frames.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const click = (p, x, y) => { p.mouseMove(x, y); p.mouseDown(x, y); p.mouseUp(x, y); };
/** Führt ein Skript aus und liefert die Konsolenausgaben. */
const run = async (t, html, files, ms = 40) => { const p = await render(html, files); t.after(() => p.dispose()); await wait(ms); p.flush(); p.out = p.console.map(c => (c.level === 'log' ? '' : c.level + ': ') + c.text); return p; };

test('Eigene Elemente: Aufwertung, Lebenszyklus, Attribute', async t => {
  const p = await run(t, `<x-a id=a n=1></x-a><script>
    class XA extends HTMLElement {
      static observedAttributes = ['n'];
      zahl = 5;
      constructor() { super(); console.log('neu', this.tagName, this.zahl); }
      connectedCallback() { console.log('drin', this.isConnected); this.innerHTML = '<b>' + this.getAttribute('n') + '</b>'; }
      disconnectedCallback() { console.log('weg'); }
      attributeChangedCallback(k, a, b) { console.log(k, a, b); }
    }
    customElements.whenDefined('x-a').then(C => console.log(C === XA));
    customElements.define('x-a', XA);
    const a = document.getElementById('a');
    a.setAttribute('n', '2'); a.setAttribute('m', '3'); a.remove();
    const b = document.createElement('x-a'); console.log(b instanceof XA, b.zahl); document.body.append(b);
    const d = document.createElement('div'); d.innerHTML = '<x-a n=7></x-a>'; console.log('lose'); document.body.append(d); d.textContent = '';
    console.log(new XA().outerHTML);
    try { new (class extends HTMLElement {})(); } catch (e) { console.log(e.name); }
  </script>`);
  assert.deepEqual(p.out, ['neu X-A 5', 'n null 1', 'drin true', 'n 1 2', 'weg', 'neu X-A 5', 'true 5', 'drin true', 'lose', 'neu X-A 5', 'n null 7', 'drin true', 'weg', 'neu X-A 5', '<x-a></x-a>', 'TypeError', 'true'].filter(x => x));
});

test('Shadow DOM: Styles bleiben innen, Slots, :host, ::slotted, ::part, Ereignisse', async t => {
  const p = await run(t, `<style>body{margin:0} p{margin:0} #aussen{height:10px} #h::part(k){width:33px}</style>
    <div id=h class=gross><p id=l>Licht</p><i slot=ende id=e>Ende</i></div><p id=aussen>x</p><script>
    const h = document.getElementById('h'), r = h.attachShadow({ mode: 'open' });
    r.innerHTML = '<style>:host{display:block;padding:5px} :host(.gross){width:200px} p{height:50px;margin:0} .k{height:20px} ::slotted(p){height:30px} .rahmen > slot{color:rgb(1,2,3)}</style><p id=innen>i</p><div class=k part=k>k</div><div class=rahmen><slot></slot></div><slot name=ende></slot>';
    console.log(h.shadowRoot === r, document.querySelector('#innen'), r.querySelector('#innen').textContent, r.host === h, r.innerHTML.length > 50);
    console.log(r.querySelector('slot').assignedElements().map(e => e.id).join(), document.getElementById('l').assignedSlot.tagName);
    console.log(getComputedStyle(document.getElementById('l')).color, getComputedStyle(h).width);
    document.addEventListener('click', e => console.log('außen', e.target.id, e.composedPath()[0].id));
    r.addEventListener('click', e => console.log('innen', e.target.id));
    h.addEventListener('eigen', () => console.log('nie')); r.addEventListener('eigen', () => console.log('eigen innen'));
    r.querySelector('#innen').dispatchEvent(new Event('eigen', { bubbles: true }));
    r.querySelector('#innen').dispatchEvent(new CustomEvent('eigen2', { bubbles: true, composed: true }));
  </script>`);
  assert.deepEqual(p.out, ['true null i true true', 'l SLOT', 'rgb(1, 2, 3) 200px', 'eigen innen']);
  const inner = p.doc.byId('h').shadow, at = n => { const r = p.rect(n); return [r.x, r.y, r.w, r.h]; };
  const find = id => [...inner.elements()].find(e => e.id === id || e.classes.has(id));
  assert.deepEqual(at(find('innen')), [5, 5, 200, 50]);
  assert.deepEqual(at(find('k')), [5, 55, 33, 20]);
  assert.deepEqual(box(p, 'l'), [5, 75, 200, 30]);
  assert.equal(box(p, 'aussen')[3], 10);
  click(p, 20, 20); click(p, 10, 80);
  assert.deepEqual(p.console.slice(-4).map(c => c.text), ['innen innen', 'außen h innen', 'innen l', 'außen l l']);
});

test('Deklarativer Shadow-Baum, adoptedStyleSheets, insertRule', async t => {
  const p = await run(t, `<body style="margin:0"><div id=h><template shadowrootmode=open><b id=b>da</b><slot></slot></template>rein</div><div id=z>z</div><style id=s></style><script>
    const s = new CSSStyleSheet(); s.replaceSync('b{display:block;height:44px} :host{display:block}');
    const r = document.getElementById('h').shadowRoot; r.adoptedStyleSheets = [s];
    const f = document.getElementById('s').sheet; f.insertRule('#z{height:12px}'); f.insertRule('@media (min-width:1px){#z{height:13px}}', 1);
    console.log(r.querySelector('b').getBoundingClientRect().height, document.getElementById('z').offsetHeight, f.cssRules.length, f.cssRules[0].selectorText);
    f.deleteRule(1); console.log(document.getElementById('z').offsetHeight, document.styleSheets.length);
  </script>`);
  assert.deepEqual(p.out, ['44 13 2 #z', '12 1']);
});

test('MutationObserver meldet Kinder, Attribute und Text gesammelt', async t => {
  const p = await run(t, `<div id=a><i></i></div><script>
    const a = document.getElementById('a'), m = new MutationObserver(l => { for (const r of l) console.log(r.type, r.target.nodeName, r.attributeName, r.oldValue, r.addedNodes.length, r.removedNodes.length); });
    m.observe(a, { childList: true, attributes: true, characterData: true, subtree: true, attributeOldValue: true });
    a.append('x'); a.firstChild.className = 'k'; a.firstChild.className = 'l'; a.lastChild.data = 'y'; a.innerHTML = '<b></b><b></b>'; document.body.append(document.createElement('p'));
    console.log('vorher'); setTimeout(() => { m.disconnect(); a.id = 'z'; }, 5);
  </script>`);
  assert.deepEqual(p.out, ['vorher', 'childList DIV null null 1 0', 'attributes I class null 0 0', 'attributes I class k 0 0', 'characterData #text null null 0 0', 'childList DIV null null 2 2']);
});

test('IntersectionObserver und ResizeObserver richten sich nach Lage und Größe', async t => {
  const p = await run(t, `<body style="margin:0"><div id=a style="height:900px">a</div><div id=b style="height:50px">b</div><script>
    new IntersectionObserver(l => l.forEach(e => console.log('io', e.target.id, e.isIntersecting))).observe(document.getElementById('b'));
    new ResizeObserver(l => l.forEach(e => console.log('ro', e.contentRect.height))).observe(document.getElementById('b'));
  </script>`);
  assert.deepEqual(p.out.sort(), ['io b false', 'ro 50']);
  p.scrollTo(400); await wait(20);
  assert.equal(p.console.at(-1).text, 'io b true');
  p.js.eval('document.getElementById("b").style.height="70px"'); await wait(30);
  assert.equal(p.console.at(-1).text, 'ro 70');
});

test('Canvas: Befehle kommen gesammelt an, fremde Bilder sperren das Auslesen', async t => {
  const log = [];
  const createCanvas = (width, height) => ({ width, height, toDataURL: () => 'data:image/png;base64,AAAA', getContext: () => new Proxy({}, { get: (_, k) => k === 'getImageData' ? (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(7) }) : (...a) => { log.push([k, ...a.map(x => typeof x === 'object' ? 'bild' : x)]); }, set: (_, k, v) => { log.push(['=' + k, v]); return true; } }) });
  const p = makePage({ 'https://fremd.example/b.png': 'x' }, { createCanvas });
  t.after(() => p.dispose());
  await p.load('https://test.example/', { html: `<canvas id=c width=100 height=40></canvas><script>
    const c = document.getElementById('c'), g = c.getContext('2d');
    g.fillStyle = 'red'; g.fillRect(1, 2, 3, 4); g.save(); g.lineWidth = 5; g.restore(); console.log(g.lineWidth, g.fillStyle, c.width, c.getContext('2d') === g, c.getContext('webgl'));
    console.log(g.getImageData(0, 0, 2, 1).data.join(), c.toDataURL().slice(0, 14), g.measureText('abcd').width);
    const i = new Image(); i.onload = () => { g.drawImage(i, 0, 0); try { c.toDataURL(); } catch (e) { console.log(e.message.split(':')[0]); } }; i.src = 'https://fremd.example/b.png';
  </script>` });
  await wait(40); p.flush();
  assert.deepEqual(p.console.map(c => c.text), ['1 red 100 true null', '7,7,7,7,7,7,7,7 data:image/png 20', 'SecurityError']);
  assert.deepEqual(log.slice(0, 5), [['=fillStyle', 'red'], ['fillRect', 1, 2, 3, 4], ['save'], ['=lineWidth', 5], ['restore']]);
  assert.deepEqual(log.at(-1), ['drawImage', 'bild', 0, 0]);
  assert.ok(p.list.ops.some(o => o.op === 'image' && o.w === 100 && o.h === 40));
});

test('Rahmen: eigene Umgebung, Nachrichten, Klicks, keine Cookies für fremde Seiten', async t => {
  const p = await run(t, `<body style="margin:0"><iframe id=f src="https://fremd.example/" width=200 height=100 style="border:0"></iframe><iframe src="https://zu.example/" width=50 height=20></iframe><script>
    addEventListener('message', e => { console.log('oben', e.origin, e.data.x, e.source === document.getElementById('f').contentWindow); e.source.postMessage('zurück', '*'); });
    document.getElementById('f').onload = () => console.log('geladen');
    try { document.getElementById('f').contentWindow.document; } catch (e) { console.log(e.name); }
  </script>`, {
    'https://fremd.example/': `<body style="margin:0"><button id=k style="width:80px;height:30px">k</button><script>console.log(parent !== window, typeof document.cookie); parent.postMessage({ x: 3 }, 'https://test.example'); parent.postMessage(1, 'https://anders.example'); addEventListener('message', e => { document.title = e.data; }); document.getElementById('k').onclick = () => { document.body.style.background = 'red'; parent.postMessage({ x: 'klick' }, '*'); };</script>`,
    'https://zu.example/': { body: 'geheim', headers: { 'x-frame-options': 'DENY' } },
  }, 120);
  const f = p.doc.byId('f')._frame;
  assert.deepEqual(p.out.filter(x => !/^warn/.test(x)), ['SecurityError', 'oben https://fremd.example 3 true', 'geladen']);
  assert.equal(f.title, 'zurück');
  assert.equal(p.calls.find(c => c.url === 'https://fremd.example/').credentials, 'omit');
  assert.ok(![...p.frames].some(x => x.doc.text.includes('geheim')));
  click(p, 20, 15); await wait(20);
  assert.equal(p.console.at(-1).text, 'oben https://fremd.example klick true');
  assert.ok(p.list.ops.some(o => o.op === 'frame'));
  p.js.eval('document.getElementById("f").remove()'); await wait(20);
  assert.ok(f.disposed);
});

test('Einbettungsregeln: X-Frame-Options und frame-ancestors', () => {
  const m = (h, p = 'https://a.example/') => mayFrame(h, 'https://b.example/', [p]);
  assert.equal(m({}), true);
  assert.equal(m({ 'x-frame-options': 'SAMEORIGIN' }), false);
  assert.equal(m({ 'content-security-policy': "default-src *; frame-ancestors 'none'" }), false);
  assert.equal(m({ 'content-security-policy': "frame-ancestors 'self' https://*.example" }), true);
  assert.equal(m({ 'content-security-policy': 'frame-ancestors https://c.example', 'x-frame-options': 'ALLOWALL' }), false);
});

test('Text, Bytes, Blob, Datenströme und Antworten', async t => {
  const p = await run(t, `<script>(async () => {
    console.log(new TextEncoder().encode('ä€').join(), new TextDecoder().decode(new Uint8Array([195, 164])));
    const d = new TextDecoder(); console.log(d.decode(new Uint8Array([226, 130]), { stream: true }) + d.decode(new Uint8Array([172])));
    const b = new Blob(['ab', new Uint8Array([99])], { type: 'text/plain' }); console.log(b.size, await b.text(), URL.createObjectURL(b));
    const r = await fetch('/d'), c = r.clone(); console.log((await r.json()).x, (await c.arrayBuffer()).byteLength, r.bodyUsed);
    try { await r.text(); } catch (e) { console.log(e.name); }
    const q = (await fetch('/d')).body.pipeThrough(new TextDecoderStream()).getReader(); console.log((await q.read()).value, (await q.read()).done);
    const s = new ReadableStream({ start(k) { k.enqueue(1); k.enqueue(2); k.close(); } }); const l = []; for await (const x of s) l.push(x); console.log(l.join());
    const k = structuredClone({ a: new Map([[1, new Date(5)]]), s: new Set([2]) }); console.log(k.a.get(1).getTime(), k.s.has(2));
    console.log([...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('')))].slice(0, 3).join());
    try { AbortSignal.abort().throwIfAborted(); } catch (e) { console.log(e.name, e instanceof DOMException); }
    const m = new MessageChannel(); m.port1.onmessage = e => console.log('port', e.data); m.port2.postMessage(4);
  })();</script>`, { 'https://test.example/d': '{"x":1}' }, 90);
  assert.deepEqual(p.out, ['195,164,226,130,172 ä', '€', '3 abc data:text/plain;base64,YWJj', '1 7 true', 'TypeError', '{"x":1} true', '1,2', '5 true', '227,176,196', 'AbortError true', 'port 4']);
});

test('atob und btoa mit Nullbytes, import() mit berechneter Adresse', async t => {
  const p = await run(t, `<script>console.log(btoa('a\\0b'), atob('YQBi').length, atob('YQBi').charCodeAt(2));
    const n = 'm'; import('./' + n + '.js').then(m => console.log(m.default, m.x)); import('./fehlt.js').catch(e => console.log(e.name));</script>`, { 'https://test.example/m.js': 'import { y } from "./n.js"; export default 4; export const x = y;', 'https://test.example/n.js': 'export const y = 6;' }, 80);
  assert.deepEqual(p.out.filter(x => !x.startsWith('error')).sort(), ['4 6', 'TypeError', 'YQBi 3 98']);
});

test('Intl und sprachabhängige Formate', async t => {
  const p = await run(t, `<script>
    console.log(new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(1234.5).replace(/\\s/g, ' '), (1234.5).toLocaleString('en-US'));
    console.log(new Date(Date.UTC(2024, 0, 2)).toLocaleDateString('de-DE', { month: 'long', day: 'numeric', timeZone: 'UTC' }), new Intl.PluralRules('en').select(1));
    console.log(['ä', 'z', 'a'].sort(new Intl.Collator('de').compare).join(''), new Intl.RelativeTimeFormat('de').format(-2, 'day'), new Intl.ListFormat('de').format(['a', 'b']), new Intl.Locale('de-AT').region);
    try { new Intl.NumberFormat('de', { style: 'currency' }); } catch (e) { console.log(e.name); }
  </script>`);
  assert.deepEqual(p.out, ['1.234,50 € 1,234.5', '2. Januar one', 'aäz vor 2 Tagen a und b AT', 'RangeError'].map(x => x.replace(' €', ' €')));
});

test('Vorlagen, TreeWalker, Range, DOMParser', async t => {
  const p = await run(t, `<template id=t><p>eins<!--k--></p><script>console.log('nie')<\/script></template><div id=d>Hallo <b>schöne</b> Welt</div><script>
    const t = document.getElementById('t'); console.log(t.childNodes.length, t.content.children.length, t.content === t.content, document.querySelectorAll('p').length, t.innerHTML.length);
    const w = document.createTreeWalker(document.importNode(t.content, true), 129), l = []; while (w.nextNode()) l.push(w.currentNode.nodeName); console.log(l.join());
    const r = document.createRange(), d = document.getElementById('d'); r.setStart(d.firstChild, 2); r.setEnd(d.lastChild, 3); console.log(r.toString(), r.cloneContents().childNodes.length); r.deleteContents(); console.log(d.innerHTML);
    const x = new DOMParser().parseFromString('<title>T</title><p id=q>x', 'text/html'); console.log(x.title, x.body.children.length, x.getElementById('q').textContent, document.getElementById('q')); document.body.append(x.getElementById('q')); console.log(document.getElementById('q').offsetHeight > 0);
    console.log(new DOMParser().parseFromString('<?xml version="1.0"?><a><c>1</c></a>', 'text/xml').documentElement.tagName);
  </script>`);
  assert.deepEqual(p.out, ['0 2 true 0 54', 'P,#comment,SCRIPT', 'llo schöne We 3', 'Halt', 'T 1 x null', 'true', 'A']);
});

test('Verlauf: popstate innerhalb derselben Seite', async t => {
  const p = await run(t, `<script>addEventListener('popstate', e => console.log('pop', location.pathname, JSON.stringify(e.state), JSON.stringify(history.state)));
    history.replaceState({ n: 0 }, ''); history.pushState({ n: 1 }, '', '/zwei'); console.log(location.pathname, history.state.n);</script>`);
  p.pop('https://test.example/', { n: 0 });
  assert.deepEqual(p.console.map(c => c.text), ['/zwei 1', 'pop / {"n":0} {"n":0}']);
});

test('Funktionen ohne window. aufrufen, Klassen für instanceof', async t => {
  const p = await run(t, `<svg id=s><path d="M0 0"/></svg><script>'use strict';
    addEventListener('x', () => console.log('x')); (0, dispatchEvent)(new Event('x'));
    console.log(document.createElement('div') instanceof HTMLDivElement, document.getElementById('s') instanceof SVGElement, document.querySelector('path').namespaceURI.slice(-3), document.createElementNS('http://www.w3.org/2000/svg', 'g').tagName, document.querySelectorAll('svg') instanceof NodeList, new (class extends Event {})('q').type);
    const e = document.createElement('i'), y = new Proxy(e, {}); y.style; console.log(typeof y.style, Object.prototype.toString.call(Intl.NumberFormat()));
  </script>`);
  assert.deepEqual(p.out, ['x', 'true true svg g true q', 'object [object Intl.NumberFormat]']);
});

test('Text mit Verlauf, unsichtbare Schriftfarbe und versteckte Sprunglinks', async t => {
  const p = await run(t, `<style>.a{background:linear-gradient(90deg,red,blue);-webkit-background-clip:text;-webkit-text-fill-color:transparent}.v{position:absolute;clip:rect(0 0 0 0);width:1px;height:1px;overflow:hidden}</style><p><span class=a>Bunt</span></p><a class=v>Versteckt</a>`);
  const ops = p.list.ops, bunt = ops.find(o => o.op === 'text' && o.text === 'Bunt');
  assert.equal(bunt.fill.kind, 'linear');
  assert.match(bunt.color, /, 0\)$/);
  assert.ok(!ops.some(o => o.op === 'gradient'), 'keine Fläche hinter dem Text');
  assert.ok(!ops.some(o => o.text === 'Versteckt'));
});

test('SVG mit wertlosen Attributen wird gültiges XML', async t => {
  const svgs = [];
  const p = makePage({}, { loadImage: async b => { svgs.push(new TextDecoder().decode(b)); return { width: 24, height: 24 }; } });
  t.after(() => p.dispose());
  await p.load('https://test.example/', { html: '<svg viewBox="0 0 24 24" data-v-1a hidden2 @klick="a<b" aria-label="x<y"><path d="M0 0h2" data-v-1a /></svg>' });
  p.flush(); await wait(20);
  assert.match(svgs[0], /data-v-1a=""/);
  assert.match(svgs[0], /aria-label="x&lt;y"/);
  assert.ok(!svgs[0].includes('@klick'));
});

test('import() verrät keine fremden Adressen, Methoden namens import bleiben', async t => {
  const other = await render('<script>import("./x.js").catch(()=>0)</script>', {}, 'https://anders.example/konto'); t.after(() => other.dispose());
  const p = await run(t, `<script>const o = { import(a) { return a + 1; } }; console.log(o.import(1), 'import("a")'.length > 5);
    for (const n of [0, 1, 2, 9]) __import(n, './geheim.js').catch(e => console.log(e.message));</script>`, {}, 80);
  assert.ok(other.js.bases.some(b => b.includes('anders.example')));
  assert.ok(p.out.length >= 5 && !p.out.join().includes('anders.example'), p.out.join());
  assert.equal(p.out[0], '2 true');
});
