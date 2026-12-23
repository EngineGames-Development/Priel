// Trennung: private Fenster, Profile, Wiederherstellung, Datenlöschung
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { runApp, check, wait, nextWindow, userData, dnsDuring } from './app-helper.js';

const server = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(`<title>Seite ${q.url}</title><h1>${q.url}</h1>`); }).listen(0, '127.0.0.1');

runApp(50000, async d => {
  const U = `http://127.0.0.1:${server.address().port}`;
  await d.go(U + '/normal'); await d.loaded('Seite /normal');
  await d.page(`document.cookie='wer=normal;max-age=9999';localStorage.wer='normal'`);

  // .onion außerhalb von Tor: Hinweis statt Fehler, und der Name geht nicht an den DNS-Anbieter
  const O = 'abcdefghijklmnopqrstuvwxyz234567abcdefghijklmnopqrstuvwx.onion';
  const asked = await dnsDuring(async () => {
    await d.go(O); check('.onion im normalen Fenster: Hinweis auf Tor', await d.until(`document.querySelector('#fail').innerText.includes('nur im Tor-Netzwerk')&&document.querySelector('#fail').innerText.includes('Im Tor-Fenster öffnen')`), await d.text('#fail')); await d.shot('i-onion');
    await d.go(U + '/normal'); await d.loaded('Seite /normal');
    check('Seiten erreichen .onion nicht', await d.page(`fetch('http://${O}/',{mode:'no-cors'}).then(()=>'da',()=>'weg')`) === 'weg');
    await d.page(`location.href='http://${O}/x'`).catch(() => {}); await wait(1200);
    await d.js(`await native.fetch({url:'http://${O}/'}).catch(()=>0)`);
  });
  check('Keine DNS-Abfrage nach .onion', !asked.some(h => h.includes('.onion')), asked);

  const p = await nextWindow(() => d.key('n', ['control', 'shift']));
  await p.shot('i-privat');
  await p.go(U + '/geheim'); check('Privates Fenster lädt', await p.loaded('Seite /geheim'), await p.title());
  check('Privates Fenster sieht keine Cookies', await p.page(`document.cookie+(localStorage.wer||'')`) === '');
  await p.page(`document.cookie='wer=privat;max-age=9999'`);
  p.win.close(); await wait(700);
  const p2 = await nextWindow(() => d.key('n', ['control', 'shift']));
  await p2.go(U + '/geheim'); await p2.loaded('Seite /geheim');
  check('Nach dem Schließen ist alles weg', await p2.page('document.cookie') === '');
  p2.win.close();
  await d.js(`await (await import('priel://app/src/ui/store.js')).flush()`);
  const disk = readFileSync(path.join(userData, 'priel.json'), 'utf8');
  check('Verlauf enthält Normales, nichts Privates', disk.includes('/normal') && !disk.includes('/geheim'));

  await d.js(`await native.profileAdd('Arbeit')`).catch(() => {});
  const { BrowserWindow } = await import('electron');
  await wait(1500);
  const w = BrowserWindow.getAllWindows().find(x => x !== d.win && !x.isDestroyed());
  check('Profil öffnet eigenes Fenster', !!w);
  const { drive } = await import('./app-helper.js'); const q = drive(w); await q.until(`document.querySelector('.dial')`);
  await q.go(U + '/arbeit'); check('Profil lädt Seiten', await q.loaded('Seite /arbeit'), await q.title());
  check('Profil hat eigene Cookies', await q.page('document.cookie') === '');
  const list = await d.js('return native.profiles()'), id = list.find(x => x.name === 'Arbeit').id;
  check('Offenes Profil lässt sich nicht löschen', !!(await d.js(`return native.profileRemove('${id}')`)).error);
  await q.js(`await (await import('priel://app/src/ui/store.js')).flush()`);
  w.close(); await wait(500);
  check('Geschlossenes Profil löschen', !(await d.js(`return native.profileRemove('${id}')`)).error && !existsSync(path.join(userData, 'profiles', id)));

  // Wiederherstellung nach Neuladen der Oberfläche
  await d.js(`const s=await import('priel://app/src/ui/store.js');s.store.settings.restore=true;s.applySettings()`);
  await wait(2700); await d.js(`await (await import('priel://app/src/ui/store.js')).flush()`);
  d.wc.reload(); await wait(800);
  check('Tabs wiederhergestellt', await d.loaded('Seite /normal'), await d.title().catch(() => ''));
  check('Normales Profil behält Cookies', (await d.page('document.cookie')).includes('wer=normal'));
  await d.go('priel://settings/data'); await wait(300);
  await d.click('#settings .set:nth-of-type(2) .switch');
  await d.button('Ausgewählte Daten löschen'); check('Daten löschen meldet Erfolg', await d.until(`document.querySelector('#settings').innerText.includes('Gelöscht')`));
  await d.go(U + '/normal'); await d.loaded('Seite /normal');
  check('Cookies und Speicher gelöscht', await d.page(`document.cookie+(localStorage.wer||'')`) === '');
});
