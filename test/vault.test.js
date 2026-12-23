import test from 'node:test'; import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path';
import { Vault, generate, parseCSV } from '../src/main/vault.js';
const safe = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('X' + Buffer.from(s).toString('base64')), decryptString: b => { if (b[0] !== 88) throw new Error('nein'); return Buffer.from(b.toString().slice(1), 'base64').toString(); } };
const inner = f => safe.decryptString(readFileSync(f));
const fresh = async () => { const f = path.join(mkdtempSync(path.join(tmpdir(), 'pv-')), 'p.bin'), v = new Vault(f, safe); await v.ready; return [v, f]; };
test('speichern, neu laden, nur exakte Herkunft', async () => {
  const [v, f] = await fresh();
  await v.put({ origin: 'https://a.example', user: 'eva', pass: 'geheim-1' });
  const w = new Vault(f, safe); await w.ready;
  assert.equal(w.matches('https://a.example')[0].user, 'eva');
  assert.equal(w.matches('https://a.example')[0].pass, undefined);
  for (const o of ['http://a.example', 'https://x.a.example', 'https://a.example:444']) assert.equal(w.matches(o).length, 0, o);
});
test('plan erkennt neu, geändert, bekannt und nie', async () => {
  const [v] = await fresh(), o = 'https://a.example';
  assert.equal(v.plan(o, 'e', '1'), 'new'); await v.put({ origin: o, user: 'e', pass: '1' });
  assert.equal(v.plan(o, 'e', '1'), null); assert.equal(v.plan(o, 'e', '2'), 'update'); assert.equal(v.plan(o, '', '1'), null);
  await v.never('https://b.example'); assert.equal(v.plan('https://b.example', 'e', '1'), null);
});
test('Hauptpasswort verschlüsselt den Inhalt zusätzlich', async () => {
  const [v, f] = await fresh();
  await v.put({ origin: 'https://a.example', user: 'eva', pass: 'geheim-1' });
  assert.match(inner(f), /geheim-1/);
  await assert.rejects(v.setMaster('', 'kurz'));
  await v.setMaster('', 'ein langes Passwort');
  assert.doesNotMatch(inner(f), /geheim-1|eva|a\.example/);
  const w = new Vault(f, safe); await w.ready;
  assert.equal(w.locked, true); assert.throws(() => w.list()); await assert.rejects(w.unlock('falsch falsch'), /falsch/); await assert.rejects(w.put({ origin: 'https://b.example', pass: 'x' }));
  await w.unlock('ein langes Passwort'); assert.equal(w.get(w.list()[0].id).pass, 'geheim-1');
  w.lock(); assert.equal(w.locked, true); await w.unlock('ein langes Passwort');
  await assert.rejects(w.setMaster('falsch falsch', '')); await w.setMaster('ein langes Passwort', ''); assert.match(inner(f), /geheim-1/);
});
test('fremde oder beschädigte Datei bleibt unverändert', async () => {
  const [, f] = await fresh(); writeFileSync(f, 'kaputt');
  const v = new Vault(f, safe); await v.ready;
  await assert.rejects(v.put({ origin: 'https://a.example', pass: 'x' })); assert.equal(readFileSync(f, 'utf8'), 'kaputt'); assert.ok(!existsSync(f + '.tmp'));
});
test('CSV hin und zurück, mit Sonderzeichen', async () => {
  const [v] = await fresh(), [w] = await fresh();
  await v.put({ origin: 'https://a.example', user: 'e,v"a', pass: 'x"y,\nz' });
  assert.deepEqual(await w.importCSV(v.exportCSV() + '"n","android://x","u","p"\r\n'), { added: 1, skipped: 1 });
  assert.equal(w.data.items[0].pass, 'x"y,\nz'); assert.deepEqual(parseCSV('a,b\r\n1,2'), [['a', 'b'], ['1', '2']]);
});
test('Vorschläge und Leckprüfung', async () => {
  const s = new Set(Array.from({ length: 200 }, () => generate())); assert.equal(s.size, 200);
  for (const p of s) assert.ok(p.length === 20 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p) && /[-_.!?+*#]/.test(p));
  const [v] = await fresh(); await v.put({ origin: 'https://a.example', user: 'e', pass: 'password' });
  const asked = [], r = await v.leaks(async u => { asked.push(u); return '1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\nAAAA:0'; });
  assert.deepEqual(asked, ['https://api.pwnedpasswords.com/range/5BAA6']); assert.equal(Object.values(r.bad)[0], 42);
});
