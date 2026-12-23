// Nimmt die Bilder für die README auf: npm run shots. Die Beispielseiten sind erfunden und kommen aus dieser Datei, nichts davon wird geladen.
import { app } from 'electron'; import { mkdirSync, writeFileSync } from 'node:fs'; import path from 'node:path';
import { runApp, check, wait, nextWindow, userData } from './app-helper.js';
import { buildHosts } from '../src/main/lists.js';
const out = path.resolve('docs/bilder'); mkdirSync(out, { recursive: true });
app.commandLine.appendSwitch('force-device-scale-factor', '1.5');
mkdirSync(path.join(userData, 'filters'), { recursive: true });
writeFileSync(path.join(userData, 'filters/phishing.bin'), buildHosts('paket-gewinn.example\nx.y\n'));
const CSS = `*{box-sizing:border-box;margin:0}body{font:17px/1.6 "Segoe UI",sans-serif;color:#1c2b33;background:#fbfaf6}h1{font:600 42px/1.15 Georgia,serif;letter-spacing:-.01em}`;
const NEWS = `<!DOCTYPE html><html lang=de><title>Küstenblatt: Wie ein Priel entsteht</title><style>${CSS}
header{display:flex;gap:32px;align-items:baseline;padding:20px 64px;border-bottom:1px solid #d9d5c8}header b{font:700 26px Georgia,serif;margin-right:auto}header a{color:#4b6470}
main{display:grid;grid-template-columns:1fr 1fr;gap:48px;padding:40px 64px;align-items:center}p{margin-top:18px}small{color:#0b7a75;font-weight:600}svg{width:100%;border-radius:10px;display:block}.t{padding:0 64px;columns:2;gap:48px}.t p{margin:0}</style>
<header><b>Küstenblatt</b><a>Watt</a><a>Inseln</a><a>Wetter</a><a>Gezeiten</a></header>
<main><div><small>Wattenmeer</small><h1>Wie ein Priel entsteht</h1><p>Zweimal am Tag zieht sich die Nordsee zurück. Was bleibt, sind Rinnen, durch die das letzte Wasser abfließt. Sie verlagern sich ständig und verändern das Watt.</p></div>
<svg viewBox="0 0 600 400"><defs><linearGradient id=h x2=0 y2=1><stop stop-color=#f3b27a /><stop offset=1 stop-color=#fbe7c6 /></linearGradient><linearGradient id=w x2=0 y2=1><stop stop-color=#f0c99a /><stop offset=1 stop-color=#2f8f97 /></linearGradient></defs><rect width=600 height=400 fill=url(#h) /><circle cx=430 cy=120 r=34 fill=#fff3d6 /><path d="M0 170H600V400H0z" fill=#a58a6c /><path d="M0 230Q200 200 600 215V400H0z" fill=#8d7459 /><path d="M420 170C360 200 520 225 430 255S180 290 260 330 330 380 250 400H470C520 360 400 335 400 315S600 270 560 235 440 195 450 170z" fill=url(#w) /></svg></main>
<div class=t><p>Priele beginnen als flache Mulden. Das ablaufende Wasser sammelt sich dort, fließt schneller und trägt Sand davon.</p><p>Bei Flut füllen sie sich zuerst. Wer im Watt unterwegs ist, sollte deshalb nur mit ortskundiger Führung gehen.</p></div>
<script>for(const u of ['https://securepubads.g.doubleclick.net/tag/js/gpt.js','https://www.google-analytics.com/analytics.js','https://connect.facebook.net/en_US/fbevents.js','https://static.criteo.net/js/ld/ld.js','https://cdn.taboola.com/libtrc/x/loader.js'])fetch(u,{mode:'no-cors'}).catch(()=>{})</script>`;
const LOGIN = `<!DOCTYPE html><html lang=de><title>Inselladen: Anmelden</title><style>${CSS}body{display:grid;grid-template-columns:1.1fr 1fr;height:100vh}aside{background:linear-gradient(160deg,#0f4c5c,#2f8f97 60%,#f0c99a);color:#fff;padding:64px;display:flex;flex-direction:column;justify-content:flex-end}form{padding:120px 72px;display:grid;gap:8px;align-content:start}h2{font:600 32px Georgia,serif;margin-bottom:18px}label{font-size:14px;color:#4b6470;margin-top:10px}input{font:inherit;padding:11px 14px;border:1px solid #b9c4c8;border-radius:8px;background:#fff}button{font:600 16px "Segoe UI";margin-top:150px;padding:13px;border:0;border-radius:8px;background:#0f4c5c;color:#fff}</style>
<aside><h1>Inselladen</h1><p>Tee, Keramik und Wolle von der Küste.</p></aside><form method=post action=/drin><h2>Anmelden</h2><label>E-Mail</label><input id=u name=u autocomplete=username><label>Passwort</label><input id=p name=p type=password><button id=b>Anmelden</button></form>`;
const page = q => { const u = new URL(q.url); return new Response(u.host === 'kuestenblatt.example' ? NEWS : u.host === 'inselladen.example' && q.method === 'GET' ? LOGIN : '<title>Willkommen</title>Willkommen', { status: u.host.endsWith('.example') ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8' } }); };
app.on('session-created', s => s.protocol.handle('https', page));
const save = async (w, name, jpg) => { await wait(700); const i = await w.wc.capturePage(); writeFileSync(path.join(out, name), jpg ? i.toJPEG(90) : i.toPNG()); console.log('bild', name, i.getSize()); };

runApp(process.argv.includes('--tor') ? 170000 : 70000, async d => {
  const size = w => w.win.setContentSize(1280, 800); size(d); await wait(600);
  if (process.argv.includes('--tor')) {
    const t = await nextWindow(() => d.js('native.windowTor()')); size(t);
    check('Tor verbunden', await t.until(`document.querySelector('#kind').textContent==='Tor'`, 150000), await t.text('#kind')); return save(t, 'tor.jpg', true);
  }
  await save(d, 'start.jpg', true);
  const { webContents } = await import('electron'), web = () => webContents.getAllWebContents().filter(w => w.getType() === 'webview').at(-1);
  const type = async (sel, text) => { const [x, y] = JSON.parse(await d.page(`(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return JSON.stringify([Math.round(r.x+30),Math.round(r.y+14)])})()`)); for (const k of ['mouseDown', 'mouseUp']) web().sendInputEvent({ type: k, x, y, button: 'left', clickCount: 1 }); await wait(250); if (text) await web().insertText(text); await wait(150); };
  await d.go('https://kuestenblatt.example/'); check('Artikel', await d.loaded('Küstenblatt: Wie ein Priel entsteht', 15000), await d.title());
  check('Zähler', await d.until(`+document.querySelector('#b-shield span')?.textContent>=4`), await d.text('#b-shield'));
  await d.click('#b-shield'); await save(d, 'schutz.png'); await d.key('Escape'); await d.js(`document.querySelector('#pop').hidden=true`);
  await d.go('https://inselladen.example/'); await d.loaded('Inselladen: Anmelden');
  await type('#u', 'eva@inselladen.example'); await type('#p', 'Nur-ein-Beispiel-1'); await type('#b');
  check('Speichern angeboten', await d.until(`document.querySelector('#askbar').innerText.includes('speichern?')`)); await d.button('Speichern'); await wait(500);
  await d.go('https://inselladen.example/'); await d.loaded('Inselladen: Anmelden'); await type('#p');
  check('Auswahl', await d.until(`!document.querySelector('#pwpop').hidden`)); await save(d, 'passwort.png');
  await d.go('https://paket-gewinn.example/'); check('Warnung', await d.until(`document.querySelector('#fail').innerText.includes('Fälschung')`)); await save(d, 'warnung.png');
  await d.go('priel://settings/privacy'); await d.until(`!document.querySelector('#settings').hidden`); await save(d, 'einstellungen.png');
  const p = await nextWindow(() => d.key('n', ['control', 'shift'])); size(p); await save(p, 'privat.jpg', true);
});
