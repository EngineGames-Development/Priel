import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCSS, matchMedia, parseDeclarations } from '../src/engine/css/parser.js';
import { parseSelectorList, query } from '../src/engine/css/selectors.js';
import { parseColor, parseLength, computeLength, resolve } from '../src/engine/css/values.js';
import { parseHTML } from '../src/engine/html/parser.js';
import { render } from './helper.js';

const decl = s => Object.fromEntries(parseDeclarations(s).map(d => [d.name, d.value]));
const len = (s, base = 200) => resolve(computeLength(parseLength(s), { em: 10, rem: 16, vw: 1000, vh: 500 }), base);

test('Regeln, Kommentare, Strings, @media, Nesting', () => {
  const s = parseCSS('/*x*/a{color:red;/*}*/content:"}"}@media (max-width:5px){b{top:0}}@font-face{x:y}.c{left:0;& d{right:0}&:hover{top:1px}}');
  assert.deepEqual(s.rules.map(r => r.selText), ['a', 'b', '.c', ':is(.c) d', ':is(.c):hover']);
  assert.equal(s.rules[0].decls[1].value, '"}"');
  assert.deepEqual(s.rules[1].media, ['(max-width:5px)']);
});
test('Kurzschreibweisen', () => {
  assert.deepEqual(decl('margin:1px 2px 3px'), { 'margin-top': '1px', 'margin-right': '2px', 'margin-bottom': '3px', 'margin-left': '2px' });
  assert.equal(decl('border:thin dashed red')['border-left-width'], '1px');
  assert.deepEqual(decl('flex:1'), { 'flex-grow': '1', 'flex-shrink': '1', 'flex-basis': '0px' });
  const f = decl('font:italic bold 12px/1.5 "A B", serif');
  assert.deepEqual([f['font-size'], f['line-height'], f['font-family']], ['12px', '1.5', '"A B", serif']);
  const b = decl('background:url(a.png) no-repeat center/cover #fff');
  assert.deepEqual([b['background-image'], b['background-size'], b['background-color']], ['url(a.png)', 'cover', '#fff']);
});
test('ungültige Werte werden verworfen', () => {
  assert.deepEqual(decl('color:notacolor;width:abc;display:foo;height:5px'), { height: '5px' });
});
test('Farben', () => {
  assert.equal(parseColor('#f00'), 'rgb(255, 0, 0)');
  assert.equal(parseColor('#ff000080'), 'rgba(255, 0, 0, 0.502)');
  assert.equal(parseColor('rgb(1 2 3 / 50%)'), 'rgba(1, 2, 3, 0.5)');
  assert.equal(parseColor('hsl(120, 100%, 25%)'), 'rgb(0, 128, 0)');
  assert.equal(parseColor('rgb(1)'), null);
});
test('Längen und calc()', () => {
  assert.equal(len('2em'), 20);
  assert.equal(len('calc(100% - 2 * 10px)'), 180);
  assert.equal(len('calc((1rem + 4px) / 2)'), 10);
  assert.equal(len('min(50%, 80px)'), 80);
  assert.equal(len('clamp(10px, 5vw, 40px)'), 40);
  assert.equal(len('calc(100% - min(50%, 80px))'), 120);
  assert.equal(parseLength('5foo'), null);
});
test('Selektoren', () => {
  const d = parseHTML('<div id=a class="x y"><p>1<p class=z data-k="ab-c">2<span></span><p>3</div><p>4');
  const q = s => query(d, s, true).map(e => e.tag + (e.text || ''));
  assert.deepEqual(q('#a > p:nth-child(odd)'), ['p1', 'p3']);
  assert.deepEqual(q('.x.y p:last-of-type, body > p'), ['p3', 'p4']);
  assert.deepEqual(q('p + p'), ['p2', 'p3']);
  assert.deepEqual(q('p ~ .z'), ['p2']);
  assert.deepEqual(q('[data-k^=ab][data-k$="c"]'), ['p2']);
  assert.deepEqual(q('p:not(.z, :first-child)'), ['p3', 'p4']);
  assert.deepEqual(q('p:has(span)'), ['p2']);
  assert.deepEqual(q('span:empty'), ['span']);
  assert.throws(() => query(d, 'p:foo'));
});
test('Spezifität', () => {
  const w = s => parseSelectorList(s)[0].spec.join();
  assert.equal(w('#a .b c'), '1,1,1');
  assert.equal(w(':is(#a, b) c:hover'), '1,1,1');
  assert.equal(w(':where(#a) b'), '0,0,1');
});
test('Media Queries', () => {
  const e = { width: 800, height: 600, dark: false };
  for (const [q, r] of [['screen and (min-width: 700px)', true], ['(max-width: 40em)', false], ['print, (orientation: landscape)', true], ['not all and (min-width:1px)', false], ['(400px <= width < 900px)', true], ['(prefers-color-scheme: dark)', false]]) assert.equal(matchMedia(q, e), r, q);
});
test('Kaskade: Spezifität, !important, Vererbung, Variablen, em', async () => {
  const p = await render(`<style>:root{--c:rgb(1,2,3)} p{color:red} #i{color:var(--c)} .k{color:blue} .k{font-size:2em} b{color:inherit;margin-left:1em} u{color:var(--fehlt, lime)!important}</style>
    <p id=i class=k style="background:white"><b id=b>x</b><u id=u style="color:red">y</u></p>`);
  const cs = id => p.engine.styles.get(p.doc.byId(id));
  assert.equal(cs('i').color, 'rgb(1, 2, 3)');
  assert.equal(cs('b').color, 'rgb(1, 2, 3)');
  assert.equal(cs('b')['margin-left'], 32);
  assert.equal(cs('u').color, 'rgb(0, 255, 0)');
});
