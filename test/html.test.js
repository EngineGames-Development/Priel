import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML, parseFragment } from '../src/engine/html/parser.js';

const body = h => parseHTML(h).body.innerHTML;

test('ergänzt html, head und body', () => {
  const d = parseHTML('<title>A &amp; B</title><p>x');
  assert.equal(d.title, 'A & B');
  assert.equal(d.root.outerHTML, '<html><head><title>A &amp; B</title></head><body><p>x</p></body></html>');
});
test('schließt p, li, dt, option und Zellen automatisch', () => {
  assert.equal(body('<p>a<p>b<div>c</div>'), '<p>a</p><p>b</p><div>c</div>');
  assert.equal(body('<ul><li>a<li>b<ul><li>c</ul><li>d</ul>'), '<ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul>');
  assert.equal(body('<select><option>1<option>2</select>'), '<select><option>1</option><option>2</option></select>');
  assert.equal(body('<table><tr><td>a<td>b<tr><td>c</table>'), '<table><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></tbody></table>');
});
test('Attribute: Anführungszeichen, ohne Wert, doppelt, Entities', () => {
  const e = parseHTML(`<a href=x?a=1&copy=2 B='"q"' c d="&uuml;" d=2>`).body.children[0];
  assert.deepEqual([...e.attrs], [['href', 'x?a=1&copy=2'], ['b', '"q"'], ['c', ''], ['d', 'ü']]);
});
test('Entities', () => {
  const t = parseHTML('&auml;&#228;&#xe4;&nbsp;&hellip;&unbekannt; &copy 2 &#128; a&b').body.text;
  assert.equal(t, 'äää\u00a0…&unbekannt; © 2 € a&b');
});
test('Skript- und Stilinhalt wird nicht als HTML gelesen', () => {
  const d = parseHTML('<script>if (a<b) "<p>"</script><p>x');
  assert.equal(d.head.children[0].text, 'if (a<b) "<p>"');
  assert.equal(d.body.innerHTML, '<p>x</p>');
});
test('Kommentare, defekte und verschachtelte Tags', () => {
  assert.equal(body('a<!-- <b> -->b<!---->c'), 'a<!-- <b> -->b<!---->c');
  assert.equal(body('1 < 2</foo></p>x<'), '1 &lt; 2<p></p>x&lt;');
  assert.equal(body('<p><b>a<p>b</b>c'), '<p><b>a</b></p><p><b>b</b>c</p>');
});
test('Formatierung läuft nicht aus Tabellenzellen heraus', () => {
  assert.equal(body('<table><tr><td><b>a<td>b</table>c'), '<table><tbody><tr><td><b>a</b></td><td>b</td></tr></tbody></table>c');
});
test('Fragment und Serialisierung', () => {
  assert.equal(parseFragment('<td>x</td><br>y').innerHTML, '<td>x</td><br>y');
});
test('übersteht zufällige Eingaben', () => {
  const parts = ['<', '>', '</', 'p', 'table', 'td', ' a="', '"', '<!--', '-->', '&', '&amp', '<script>', '</script>', '<b>', '</b>', '<svg>', '/', 'x', '<td>', '<a>', '</table>', '<li>'];
  let s = 7;
  const rnd = n => (s = (s * 48271) % 2147483647) % n;
  for (let i = 0; i < 3000; i++) parseHTML(Array.from({ length: 25 }, () => parts[rnd(parts.length)]).join('')).root.outerHTML;
});
