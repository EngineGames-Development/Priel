import test from 'node:test';
import assert from 'node:assert/strict';
import { render, box } from './helper.js';
import { StyleEngine, PROPERTY_NAMES } from '../src/engine/style.js';
import { Element, Text } from '../src/engine/dom.js';
import { hitTest } from '../src/engine/paint.js';

test('Teilberechnung liefert dasselbe wie eine vollständige', async () => {
  const p = await render(`<style>.a{color:red}.a .b{font-size:2em}.b+.c{margin:3px}.c~p{padding:1px}p:nth-child(2n){color:blue}[data-x] i{width:5px}.d>.a{border:1px solid}:empty{height:4px}.b::before{content:"x"}.a:hover p{top:1px}</style><body>${'<div class=a><p class=b>1<i>2</i></p><p class=c>3</p><p>4</p></div>'.repeat(6)}`);
  let s = 11, saved = 0;
  const rnd = n => (s = (s * 48271) % 2147483647) % n;
  for (let k = 0; k < 400; k++) {
    const all = [...p.doc.body.elements()], e = all[rnd(all.length)];
    switch (all.length < 8 ? 3 : rnd(7)) {
      case 0: e.set('class', ['a', 'b', 'c', 'd', 'a c', ''][rnd(6)]); break;
      case 1: e.set('style', ['color:green', 'font-size:9px', '--v:1'][rnd(3)]); break;
      case 2: e.remove(); break;
      case 3: { const n = new Element(['p', 'i', 'div'][rnd(3)], p.doc); n.append(new Text('n', p.doc)); (all.length ? e : p.doc.body).append(n); break; }
      case 4: e.set('data-x', '1'); break;
      case 5: e.text = rnd(2) ? 'neu' : ''; break;
      case 6: { const was = p.state.hover; p.state.hover = new Set([e]); p.restate(was, p.state.hover); break; }
    }
    p.dirty = true;
    p.update();
    if (p.engine.computed < p.engine.styles.size) saved++;
    const full = new StyleEngine(p.sheets(), p.env, p.state);
    full.run(p.doc);
    assert.equal(p.engine.styles.size, full.styles.size);
    for (const [el, cs] of full.styles) for (const n of PROPERTY_NAMES) assert.deepEqual(p.engine.styles.get(el)[n], cs[n], `Schritt ${k}: ${n} an ${el.outerHTML.slice(0, 80)}`);
    assert.equal(p.engine.pseudos.before.size, full.pseudos.before.size);
  }
  assert.ok(saved > 200, `nur ${saved}-mal gespart`);
});
test(':has() mit Zuständen und nach DOM-Änderungen', async () => {
  const p = await render('<style>.x:has(.on){color:red}.y:has(b:hover){color:blue}i:hover{color:green}</style><div id=a class=x><p><b id=b>1</b></p></div><div id=c class=y><p><b id=d>2</b><i id=e>3</i></p></div>');
  const id = x => p.doc.byId(x), color = x => { p.dirty = true; p.update(); return String(p.engine.styles.get(id(x)).color); };
  const a = color('a'), c = color('c');
  id('b').set('class', 'on');
  assert.notEqual(color('a'), a);
  p.state.hover = new Set([id('d')]); p.restate(new Set(), p.state.hover);
  assert.notEqual(color('c'), c);
});
test('sticky bleibt oben und endet mit dem Container', async () => {
  const p = await render('<style>body{margin:0}#s{position:sticky;top:10px;height:20px}#c{height:1000px}#n{height:2000px}</style><div id=c><div id=s></div></div><div id=n></div>');
  const at = (scroll, y) => { p.scrollTo(scroll); return p.hit(5, y)?.id; };
  assert.equal(at(0, 15), 's');
  assert.equal(at(500, 15), 's');
  assert.equal(at(500, 35), 'c');
  assert.equal(at(1100, 15), 'n');
});
test('Endzustand von Animationen mit forwards, Web-Font wird geladen', async () => {
  const fonts = [];
  const { makePage } = await import('./helper.js');
  const p = makePage({ 'https://test.example/f.woff2': 'x' }, { loadFont: async (_p, a) => fonts.push(a) });
  await p.load('https://test.example/', { html: '<style>@font-face{font-family:"F";src:url(f.woff2) format("woff2")}@keyframes k{0%{opacity:0}to{opacity:1}}#a{opacity:0;animation:k 1s forwards;font-family:F, serif}#b{opacity:0;animation:k 1s}</style><p id=a>x<p id=b>y' });
  await new Promise(r => setTimeout(r, 30));
  const cs = id => p.engine.styles.get(p.doc.byId(id));
  assert.deepEqual([cs('a').opacity, cs('b').opacity], [1, 0]);
  assert.equal(fonts.length, 1);
  assert.match(cs('a').fam, new RegExp(fonts[0]));
  p.dispose();
});
test('float wirkt nicht auf Flex-Elemente', async () => {
  const p = await render('<style>body{margin:0}#l{display:flex}#c{float:left}#i{display:block;width:120px;height:18px}</style><div id=l><div id=c><img id=i src=x></div></div>');
  assert.deepEqual(box(p, 'i'), [0, 0, 120, 18]);
});
