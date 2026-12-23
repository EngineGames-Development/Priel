import test from 'node:test'; import assert from 'node:assert/strict'; import { once } from 'node:events';
import { Helper } from '../src/main/helper.js';
const lag = async run => { let worst = 0, last = Date.now(); const t = setInterval(() => { worst = Math.max(worst, Date.now() - last); last = Date.now(); }, 5); await run(); clearInterval(t); return worst; };
test('Ausgabe und Ende', async () => { const h = new Helper(process.execPath, ['-e', 'console.log("hallo");process.exitCode=3']); let s = ''; h.on('data', b => { s += b; }); h.worker.ref(); const [c] = await once(h, 'exit'); assert.equal(c, 3); assert.match(s, /hallo/); });
test('Beenden, auch bevor die Prozessnummer bekannt ist', async () => { const h = new Helper(process.execPath, ['-e', 'setInterval(()=>{},1e3)']); h.worker.ref(); h.kill(); await once(h, 'exit'); assert.throws(() => process.kill(h.pid, 0)); });
test('fehlendes Programm meldet einen Fehler', async () => { const h = new Helper('C:/gibt/es/nicht.exe', []); h.worker.ref(); const [e] = await once(h, 'error'); assert.match(e.message, /ENOENT/); });
