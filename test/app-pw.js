// Passwörter, Phishing-Warnung, Schutz vor Wiedererkennung
import { createServer } from 'node:http'; import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'; import path from 'node:path';
import { runApp, check, wait, userData } from './app-helper.js';
import { buildHosts } from '../src/main/lists.js';
mkdirSync(path.join(userData, 'filters'), { recursive: true });
writeFileSync(path.join(userData, 'filters/phishing.bin'), buildHosts('falle.example\n' + 'x.y\n'));
const seen = [];
const FP = `<script>window.fp=(()=>{const c=document.createElement('canvas');c.width=200;c.height=60;const x=c.getContext('2d');x.fillStyle='#f60';x.fillRect(10,5,120,40);x.fillStyle='#069';x.font='16px Arial';x.fillText('Priel mißt',4,30);const u=c.toDataURL();return {u,again:u===c.toDataURL(),hc:navigator.hardwareConcurrency,native:/native code/.test(HTMLCanvasElement.prototype.toDataURL.toString())}})()</script>`;
const srv = createServer((q, r) => {
  const u = new URL(q.url, 'http://x'); let b = ''; q.on('data', c => b += c).on('end', () => {
    r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (q.method === 'POST') { seen.push(b); return r.end('<title>Drin</title>Willkommen'); }
    if (u.pathname === '/neu') return r.end('<title>Neu</title><form method=post action=/drin><input name=u autocomplete=username><input id=p name=p type=password autocomplete=new-password><input id=p2 type=password autocomplete=new-password><button>Konto anlegen</button></form>');
    if (u.pathname === '/fp') return r.end('<title>FP</title>' + FP + '<iframe src="/fp2"></iframe>');
    if (u.pathname === '/fp2') return r.end(FP);
    r.end('<title>Login</title><form method=post action=/drin style="padding:60px"><input id=u name=u autocomplete=username><br><input id=p name=p type=password><button id=b>Anmelden</button></form>');
  });
}).listen(0, '127.0.0.1');
runApp(75000, async d => {
  const port = srv.address().port, A = `http://a.example:${port}`, B = `http://b.example:${port}`;
  await d.js(`const s=await import('priel://app/src/ui/store.js');s.store.settings.shields.https=false;s.applySettings()`);
  const { webContents } = await import('electron'), page = () => webContents.getAllWebContents().find(w => w.getType() === 'webview');
  const type = async (sel, t) => { const r = JSON.parse(await d.page(`(()=>{const r=document.querySelector('${sel}').getBoundingClientRect();return JSON.stringify([r.x+20,r.y+8])})()`)); const w = page(); for (const k of ['mouseDown', 'mouseUp']) w.sendInputEvent({ type: k, x: r[0] | 0, y: r[1] | 0, button: 'left', clickCount: 1 }); await wait(150); if (t) await w.insertText(t); };
  const P = 'Geheim-äß"1';
  await d.go(A + '/'); check('Loginseite', await d.loaded('Login', 15000));
  await type('#u', 'eva@a.example'); await type('#p', P); await type('#b');
  check('Nach der Anmeldung: Angebot zum Speichern', await d.until(`document.querySelector('#askbar').innerText.includes('speichern?')`), await d.text('#askbar'));
  check('Benutzername erkannt', (await d.text('#askbar')).includes('eva@a.example')); await d.shot('p-speichern');
  await d.button('Speichern'); await wait(400);
  const raw = readFileSync(path.join(userData, 'passwords.bin'));
  check('Datei verschlüsselt', raw.length > 100 && !raw.includes('Geheim') && !raw.includes('eva@'));
  await d.go(A + '/'); check('Loginseite 2', await d.loaded('Login'));
  check('Ohne Klick wird nichts eingefügt', await d.page(`document.querySelector('#p').value`) === '');
  await type('#p'); check('Auswahl am Feld', await d.until(`!document.querySelector('#pwpop').hidden && document.querySelector('#pwpop').innerText.includes('eva@')`), await d.text('#pwpop')); await d.shot('p-auswahl');
  await d.js(`document.querySelector('#pwpop button').click()`); await wait(500);
  check('Beide Felder ausgefüllt', await d.page(`document.querySelector('#u').value+'|'+document.querySelector('#p').value`) === 'eva@a.example|' + P);
  await type('#b'); check('Angemeldet', await d.loaded('Drin')); await wait(600);
  check('Bekanntes Passwort: keine Nachfrage', await d.js(`return document.querySelector('#askbar').hidden`));
  check('Server bekam dasselbe Passwort', seen.length === 2 && seen[0] === seen[1]);
  await d.go(B + '/'); await d.loaded('Login'); await type('#p'); await wait(500);
  check('Andere Website bekommt nichts angeboten', await d.js(`return document.querySelector('#pwpop').hidden`));
  const id = (await d.js('return native.pwList()')).items[0].id, tab = page().id;
  check('Auch nicht auf direkte Anfrage', !!(await d.js(`return native.pwFill(${tab},${JSON.stringify(id)})`)).error && await d.page(`document.querySelector('#p').value`) === '');
  await d.go(B + '/neu'); await d.loaded('Neu'); await type('#p');
  check('Vorschlag bei neuem Konto', await d.until(`document.querySelector('#pwpop').innerText.includes('vorschlagen')`)); await d.js(`document.querySelector('#pwpop button').click()`); await wait(500);
  const two = await d.page(`document.querySelector('#p').value+' '+document.querySelector('#p2').value`), [x, y] = two.split(' ');
  check('Vorschlag in beiden Feldern', x.length === 20 && x === y);
  check('Seite kommt nicht an den Speicher', await d.page('typeof ipcRenderer + typeof require + typeof native') === 'undefinedundefinedundefined');
  await d.js(`document.querySelector('#b-settings').click()`); await wait(300); await d.button('Passwörter'); await d.until(`document.querySelector('#settings .rows .set')`); await d.shot('p-einstellungen');
  await d.button('Anzeigen'); check('Anzeigen', await d.until(`document.querySelector('#settings .rows code')?.textContent===${JSON.stringify(P)}`));
  await d.js(`const r=await native.pwMaster('','ein langes Hauptpasswort');if(r.error)throw new Error(r.error);await native.pwLock()`);
  check('Gesperrt', await d.until(`document.querySelector('#settings').innerText.includes('ist gesperrt')`)); check('Gesperrt: keine Liste', !!(await d.js('return native.pwList()')).error);
  check('Falsches Hauptpasswort', !!(await d.js(`return native.pwUnlock('falsch falsch')`)).error); check('Entsperren', !(await d.js(`return native.pwUnlock('ein langes Hauptpasswort')`)).error);

  await d.go(`http://falle.example:${port}/`); check('Phishing-Warnung', await d.until(`document.querySelector('#fail').innerText.includes('Fälschung')`)); await d.shot('p-phishing');
  const fp = async o => { await d.go(o + '/fp'); await d.until(`document.querySelector('.tab[aria-selected=true] .t').textContent==='FP'`); await wait(700); return JSON.parse(await d.page(`JSON.stringify({...fp,frame:document.querySelector('iframe').contentWindow.fp?.u})`)); };
  const a = await fp(A), b = await fp(B), a2 = await fp(A);
  check('Fingerabdruck: je Website anders', a.u !== b.u); check('Fingerabdruck: innerhalb der Website gleich', a.u === a2.u && a.again && a.hc === a2.hc); check('Eingebettete Seiten ebenso', a.frame === a.u); check('Funktionen wirken unverändert', a.native);
  await d.js(`const s=await import('priel://app/src/ui/store.js');s.store.settings.shields.finger=false;s.applySettings();await new Promise(r=>setTimeout(r,60))`);
  const o1 = await fp(A), o2 = await fp(B); check('Abschaltbar', o1.u === o2.u && o1.u !== a.u);
  check('Protokoll ohne Adressen', /Start \d/.test(readFileSync(path.join(userData, 'ablauf.log'), 'utf8')) && !/example/.test(readFileSync(path.join(userData, 'ablauf.log'), 'utf8')));
});
