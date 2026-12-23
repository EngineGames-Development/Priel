import test from 'node:test';
import assert from 'node:assert/strict';
import { render, makePage, box } from './helper.js';

const logs = p => p.console.map(c => `${c.level}: ${c.text}`);
const wait = ms => new Promise(r => setTimeout(r, ms));
const click = (p, id, ev) => { const [x, y, w, h] = box(p, id); p.mouseMove(x + w / 2, y + h / 2); p.mouseDown(x + w / 2, y + h / 2, ev); p.mouseUp(x + w / 2, y + h / 2, ev); };
const run = async (html, files) => { const p = await render(html, files); await wait(30); p.flush(); return p; };

test('DOM-Änderungen wirken sich auf das Layout aus', async t => {
  const p = await run(`<body style="margin:0"><div id=a></div><script>
    const a = document.getElementById('a');
    a.innerHTML = '<p class=x>eins</p>'; a.append('zwei', document.createElement('b'));
    a.querySelector('.x').classList.add('y'); a.style.width = '50px'; a.dataset.fooBar = 1;
    console.log(a.outerHTML, a.children.length, a.getBoundingClientRect().width);
  </script>`);
  t.after(() => p.dispose());
  assert.deepEqual(logs(p), ['log: <div id="a" style="width: 50px" data-foo-bar="1"><p class="x y">eins</p>zwei<b></b></div> 2 50']);
});
test('Ereignisse: Reihenfolge, preventDefault, Inline-Handler', async t => {
  const p = await run(`<div id=o onclick="console.log('inline', event.type)"><a id=l href=/weg>Link</a></div><script>
    const o = document.querySelector('#o'), l = document.querySelector('#l');
    document.addEventListener('click', e => console.log('doc', e.target.id));
    o.addEventListener('click', () => console.log('capture'), true);
    l.addEventListener('click', e => { console.log('ziel'); e.preventDefault(); }, { once: true });
  </script>`);
  t.after(() => p.dispose());
  click(p, 'l');
  assert.deepEqual(logs(p), ['log: capture', 'log: ziel', 'log: inline click', 'log: doc l']);
  assert.ok(!p.calls.some(c => c.navigate));
  click(p, 'l');
  assert.equal(p.calls.at(-1).navigate, 'https://test.example/weg');
  click(p, 'l', { ctrlKey: true });
  assert.equal(p.calls.at(-1).tab, 'https://test.example/weg');
});
test('Timer, Promises, async, fetch mit CORS', async t => {
  const p = await run(`<script>
    setTimeout(() => console.log('timer'), 5);
    Promise.resolve().then(() => console.log('micro'));
    (async () => {
      console.log((await (await fetch('/d.json')).json()).x);
      console.log((await fetch('https://offen.example/')).ok);
      try { await fetch('https://zu.example/'); } catch (e) { console.log(e.name); }
    })();
  </script>`, { 'https://test.example/d.json': '{"x":7}', 'https://offen.example/': { body: '', headers: { 'access-control-allow-origin': '*' } }, 'https://zu.example/': 'geheim' });
  t.after(() => p.dispose());
  await wait(30);
  const l = logs(p);
  for (const e of ['log: micro', 'log: timer', 'log: 7', 'log: true', 'log: TypeError']) assert.ok(l.includes(e), e + ' fehlt in ' + l);
});
test('Sandbox: kein Zugriff auf Host, Endlosschleife wird abgebrochen', async t => {
  const p = await run('<script>console.log(typeof process, typeof require, typeof __h, typeof globalThis.electron)</script><script>for(;;);</script><script>console.log("weiter")</script>');
  t.after(() => p.dispose());
  const l = logs(p);
  assert.equal(l[0], 'log: undefined undefined undefined undefined');
  assert.match(l[1], /Zeitlimit/);
  assert.equal(l[2], 'log: weiter');
});
test('Webseiten kommen nicht an lokale oder interne Adressen', async t => {
  const p = await run('<img src="file:///c:/x.png"><a id=a href="priel://start/">x</a><script src="priel://app/x.js"></script>');
  t.after(() => p.dispose());
  click(p, 'a');
  assert.equal(p.calls.length, 0);
});
test('Formulare: Eingabe, Checkbox, Absenden', async t => {
  const p = await run(`<form action=/s><input id=q name=q value=a><input type=checkbox id=c name=c><select id=s name=s><option value=1>eins<option value=2>zwei</select><input type=hidden name=h value="ü &"><button id=b>Los</button></form>
    <script>q.oninput = e => console.log(e.target.value)</script>`);
  t.after(() => p.dispose());
  click(p, 'q');
  p.key({ key: 'End' }); p.key({ key: 'b' }); p.key({ key: 'x' }); p.key({ key: 'Backspace' });
  assert.deepEqual(logs(p), ['log: ab', 'log: abx', 'log: ab']);
  click(p, 'c'); click(p, 's'); click(p, 'b');
  assert.equal(p.calls.at(-1).navigate, 'https://test.example/s?q=ab&c=on&s=2&h=%C3%BC+%26');
});
test('dynamische Skripte, document.write, localStorage, History', async t => {
  const p = await run(`<script>
    document.write('<i id=w>w</i>');
    const s = document.createElement('script'); s.src = '/a.js'; s.onload = () => console.log('geladen'); document.body.append(s);
    localStorage.k = 'v'; console.log(localStorage.getItem('k'), localStorage.length, w.textContent);
    history.pushState({ a: 1 }, '', '/neu'); console.log(location.pathname, history.state, document.querySelector('#w') === w);
    var top1 = 5; console.log(window.top1, undefinedName ?? 'x');
  </script>`, { 'https://test.example/a.js': 'console.log("a.js")' });
  t.after(() => p.dispose());
  const l = logs(p);
  assert.equal(l[0], 'log: v 1 w');
  assert.equal(l[1], 'log: /neu {a: 1} true');
  assert.match(l[2], /ReferenceError/);
  assert.deepEqual(l.slice(3), ['log: a.js', 'log: geladen']);
});
test('Textauswahl', async t => {
  const p = await run('<body style="margin:0"><p style="margin:0">Hallo Welt<p style="margin:0">zwei');
  t.after(() => p.dispose());
  p.selectAll();
  assert.equal(p.selection.text(), 'Hallo Welt\nzwei');
  p.mouseDown(48, 8); p.mouseMove(79, 8); p.mouseUp(79, 8);
  assert.equal(p.selection.text(), 'Welt');
});
test('ES-Module: Importe, Import-Map, dynamischer Import, einmalige Ausführung', async t => {
  const js = body => ({ body, headers: { 'content-type': 'text/javascript' } });
  const p = await run(`<script type=importmap>{"imports":{"lib":"/lib.js"}}</script><script type=module>
    import { a } from './a.js'; import lib from 'lib';
    console.log(a, lib); console.log((await import('./dyn.js')).d);
  </script><script type=module src=/a.js></script><script type=module>import './fehlt.js'</script>`, {
    'https://test.example/a.js': js('import"./b.js";export const a = 1; console.log("a", import.meta.url)'), 'https://test.example/b.js': js('export * from "./a.js"'),
    'https://test.example/lib.js': js('export default "lib"'), 'https://test.example/dyn.js': js('export const d = "dyn"'),
  });
  t.after(() => p.dispose());
  const l = logs(p);
  assert.deepEqual(l.filter(x => x.startsWith('log')), ['log: a https://test.example/a.js', 'log: 1 lib', 'log: dyn']);
  assert.ok(l.some(x => /Modul nicht geladen/.test(x)));
});
test('CORS-Preflight', async t => {
  const h = o => ({ body: 'ok', headers: { 'access-control-allow-origin': '*', ...o } });
  const p = await run(`<script>(async () => { for (const u of ['ja', 'nein']) try { console.log(u, (await fetch('https://' + u + '.example/', { method: 'PUT', headers: { 'X-A': '1' } })).ok); } catch (e) { console.log(u, e.name); } })()</script>`,
    { 'https://ja.example/': h({ 'access-control-allow-methods': 'PUT', 'access-control-allow-headers': 'x-a' }), 'https://nein.example/': h({}) });
  t.after(() => p.dispose());
  assert.deepEqual(logs(p).filter(x => x.startsWith('log')), ['log: ja true', 'log: nein TypeError']);
  assert.deepEqual(p.calls.map(c => c.method), ['OPTIONS', 'PUT', 'OPTIONS']);
});
