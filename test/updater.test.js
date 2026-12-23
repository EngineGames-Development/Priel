import test from 'node:test'; import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto'; import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'; import { tmpdir } from 'node:os'; import path from 'node:path';
import { Updater, newer } from '../src/main/updater.js';
const { publicKey, privateKey } = generateKeyPairSync('ed25519'), key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
function world({ version = '1.2.0', body = Buffer.alloc(300000, 7), signer = privateKey, change } = {}) {
  const m = { version, file: 'Priel-Setup.exe', size: body.length, sha256: createHash('sha256').update(body).digest('hex') };
  const text = Buffer.from(JSON.stringify(m)), files = { 'latest.json': text, 'latest.json.sig': Buffer.from(sign(null, text, signer).toString('base64')), 'Priel-Setup.exe': body }, asked = [], ran = [];
  change?.(files);
  const u = new Updater({ feed: 'https://u.example/x/', key, version: '1.1.0', dir: path.join(mkdtempSync(path.join(tmpdir(), 'pu-')), 'u'), fetch: async a => { const n = a.split('/').at(-1); asked.push(n); return files[n] ? new Response(files[n]) : new Response('', { status: 404 }); }, run: (...a) => ran.push(a) });
  return { u, asked, ran };
}
test('Versionen', () => { assert.ok(newer('1.10.0', '1.9.9')); assert.ok(!newer('1.1.0', '1.1.0')); assert.ok(!newer('1.0.9', '1.1.0')); assert.throws(() => newer('x', '1.0.0')); });
test('lädt, prüft und startet das Update', async () => { const { u, ran } = world(); await u.check(); assert.equal(u.state, 'ready', u.error); await u.install(true); assert.deepEqual(ran[0][1], ['/S', '--updated', '--force-run']); assert.ok(existsSync(ran[0][0])); });
test('gleiche oder ältere Version: nichts', async () => { for (const version of ['1.1.0', '1.0.0']) { const { u, asked } = world({ version }); await u.check(); assert.equal(u.state, 'idle'); assert.ok(!asked.includes('Priel-Setup.exe')); } });
test('falscher Schlüssel oder geänderte Beschreibung: kein Download', async () => {
  for (const o of [{ signer: generateKeyPairSync('ed25519').privateKey }, { change: f => { f['latest.json'] = Buffer.from(f['latest.json'].toString().replace('1.2.0', '9.2.0')); } }]) { const { u, asked } = world(o); await u.check(); assert.equal(u.state, 'error'); assert.match(u.error, /Signatur/); assert.ok(!asked.includes('Priel-Setup.exe')); }
});
test('ausgetauschter Installer wird verworfen', async () => { for (const n of [300000, 400000, 10]) { const { u, ran } = world({ change: f => { f['Priel-Setup.exe'] = Buffer.alloc(n, 8); } }); await u.check(); assert.equal(u.state, 'error'); assert.equal(await u.install(), false); assert.equal(ran.length, 0); } });
test('nach dem Download veränderte Datei startet nicht', async () => { const { u, ran } = world(); await u.check(); writeFileSync(u.file, 'böse'); assert.equal(await u.install(), false); assert.equal(ran.length, 0); });
test('ohne Quelle bleibt alles aus', async () => { const u = new Updater({ feed: '', key }); assert.equal((await u.check()).state, 'unset'); });
