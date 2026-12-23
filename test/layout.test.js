import test from 'node:test';
import assert from 'node:assert/strict';
import { render, box } from './helper.js';

const css = 'body{margin:0;font-size:10px;line-height:20px}div,p{margin:0}';
const lay = async (style, html) => { const p = await render(`<style>${css}${style}</style>${html}`); return id => box(p, id); };

test('Boxmodell, box-sizing, auto-Ränder, Prozent', async () => {
  const b = await lay('#a{width:100px;padding:10px;border:5px solid;margin:0 auto}#b{box-sizing:border-box;width:50%;padding:10px;height:40px}', '<div id=a>x</div><div id=b></div>');
  assert.deepEqual(b('a'), [335, 0, 130, 50]);
  assert.deepEqual(b('b'), [0, 50, 400, 40]);
});
test('Außenabstände fallen zusammen', async () => {
  const b = await lay('#a{margin:10px 0}#b{margin:30px 0}#c{margin-top:20px}#d{margin-top:-5px}', '<div id=a>x</div><div id=b><div id=c>y</div></div><div id=d>z</div>');
  assert.equal(b('a')[1], 0 + 10);
  assert.equal(b('b')[1], 60);
  assert.equal(b('c')[1], 60);
  assert.equal(b('d')[1], 60 + 20 + 25);
});
test('Zeilenumbruch und Ausrichtung', async () => {
  const b = await lay('#a{width:50px}#r{text-align:right}', '<div id=a>aaaa bbbb cccc<b id=k>dd</b></div><div id=r><span id=s>abcd</span></div>');
  assert.equal(b('a')[3], 40);
  assert.deepEqual(b('k').slice(0, 1), [20]);
  assert.equal(b('s')[0], 780);
});
test('Wörter über Inline-Grenzen werden nicht getrennt', async () => {
  const b = await lay('#a{width:50px}', '<div id=a>aaaa bbbb<b id=k>cc</b></div>');
  assert.deepEqual([b('k')[0], b('a')[3]], [20, 40]);
});
test('white-space: pre und nowrap', async () => {
  const b = await lay('#a{white-space:pre}#b{width:20px;white-space:nowrap}', '<div id=a>a\n  b\nc</div><div id=b><span id=s>aa bb cc</span></div>');
  assert.equal(b('a')[3], 60);
  assert.deepEqual([b('b')[3], b('s')[2]], [20, 40]);
});
test('Floats und clear', async () => {
  const b = await lay('#l{float:left;width:100px;height:50px}#r{float:right;width:50px;height:30px}#c{clear:both}#o{overflow:hidden}', '<div id=l></div><div id=r></div><div id=t><span id=s>x</span></div><div id=o>y</div><div id=c>z</div>');
  assert.deepEqual(b('r').slice(0, 2), [750, 0]);
  assert.equal(b('s')[0], 100);
  assert.deepEqual(b('o').slice(0, 3), [100, 20, 650]);
  assert.equal(b('c')[1], 50);
});
test('Flex: grow, shrink, gap, justify, align, Umbruch, Spalte', async () => {
  const b = await lay('.f{display:flex;gap:10px;width:310px}#a{flex:1}#b{flex:2}#j{justify-content:space-between;align-items:center;height:60px}#w{flex-wrap:wrap;width:100px}#w div{width:60px}#v{flex-direction:column;height:100px;gap:0}#v2{flex:1}.s{display:flex;width:100px}.s div{width:80px}',
    '<div class=f><div id=a>x</div><div id=b>y</div></div><div class=f id=j><div id=p>x</div><div id=q>y</div></div><div class=f id=w><div id=w1>1</div><div id=w2>2</div></div><div class=f id=v><div>x</div><div id=v2></div></div><div class=s><div id=s1></div><div></div></div>');
  assert.deepEqual([b('a')[2], b('b')[0], b('b')[2]], [100, 110, 200]);
  assert.deepEqual([b('p')[0], b('q')[0], b('p')[1] - b('j')[1]], [0, 305, 20]);
  assert.equal(b('w2')[1] - b('w1')[1], 30);
  assert.equal(b('v2')[3], 80);
  assert.equal(b('s1')[2], 50);
});
test('Grid: fr, repeat, auto-fill, span, Bereiche', async () => {
  const b = await lay('.g{display:grid;width:320px;gap:10px}#g{grid-template-columns:100px 1fr 1fr}#c{grid-column:span 2}#h{grid-template-columns:repeat(auto-fill,minmax(100px,1fr))}#k{grid-template-areas:"a b" "a c";grid-template-columns:20px 1fr}#x{grid-area:c}',
    '<div class=g id=g><div>1</div><div id=b>2</div><div>3</div><div id=c>4</div></div><div class=g id=h><div id=h1>1</div><div>2</div><div>3</div><div id=h4>4</div></div><div class=g id=k><div id=x>x</div></div>');
  assert.deepEqual([b('b')[0], b('b')[2]], [110, 100]);
  assert.deepEqual([b('c')[2], b('c')[1]], [210, 30]);
  assert.deepEqual([b('h1')[2], b('h4')[1] - b('h1')[1]], [100, 30]);
  assert.equal(b('x')[0], 30);
});
test('Tabellen: Spaltenbreiten, colspan, rowspan, vertikale Mitte', async () => {
  const b = await lay('td{padding:0}', '<table id=t width=200 cellspacing=0><tr><td id=a width=50>a<td id=b rowspan=2><span id=s>b</span><tr><td height=60>c<tr><td id=c colspan=2>d</table>');
  assert.deepEqual(b('a'), [0, 0, 50, 20]);
  assert.deepEqual(b('b'), [50, 0, 150, 80]);
  assert.equal(b('s')[1], 35);
  assert.deepEqual(b('c'), [0, 80, 200, 20]);
});
test('Positionierung: relative, absolute, fixed', async () => {
  const b = await lay('#r{position:relative;left:5px;width:200px;height:100px}#a{position:absolute;right:10px;bottom:10px;width:20px;height:20px}#s{position:absolute;inset:10px}#c{position:absolute;inset:0;margin:auto;width:50px;height:50px}#f{position:fixed;top:1px;right:0}', '<div id=r><div id=a></div><div id=s></div><div id=c></div></div><div id=f>abcd</div>');
  assert.deepEqual(b('a'), [175, 70, 20, 20]);
  assert.deepEqual(b('s'), [15, 10, 180, 80]);
  assert.deepEqual(b('c'), [80, 25, 50, 50]);
  assert.deepEqual(b('f').slice(0, 2), [780, 1]);
});
test('Bilder behalten das Seitenverhältnis', async () => {
  const p = await render(`<style>${css}img{display:block}</style><img id=a src=a.png><img id=b src=a.png width=80><img id=c src=a.png style="max-width:20px">`, { 'https://test.example/a.png': { body: 'x', headers: { 'content-type': 'image/png' } } });
  assert.deepEqual([box(p, 'a').slice(2), box(p, 'b').slice(2), box(p, 'c').slice(2)], [[40, 20], [80, 40], [20, 10]]);
});
test('display:none, contents und Pseudoelemente', async () => {
  const b = await lay('#n{display:none}#c{display:contents}#q:before{content:"ab"}#q{float:left}', '<div id=n>x</div><div id=c><div id=i>y</div></div><div id=q>c</div>');
  assert.equal(b('n'), null);
  assert.equal(b('i')[1], 0);
  assert.equal(b('q')[2], 15);
});
test('center zentriert die Tabelle, nicht ihren Inhalt; Grid-Bereiche mit Großbuchstaben', async () => {
  const b = await lay('td{padding:0}#g{display:grid;grid-template:"spalteA inhaltB" auto / 100px 1fr}#x{grid-area:inhaltB}', '<center><table id=t width=200 cellspacing=0><tr><td><span id=s>ab</span></table></center><div id=g><div id=x>x</div></div>');
  assert.deepEqual([b('t')[0], b('s')[0], b('x')[0]], [300, 300, 100]);
});
