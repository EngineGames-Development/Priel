// Seiten, Schutz, Berechtigungen, Downloads, Erweiterungen, Einstellungen
import { createServer } from 'node:http';
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { runApp, check, wait, userData, answerDialog } from './app-helper.js';

const seen = [];
const server = createServer((q, r) => {
  const u = new URL(q.url, 'http://x'), host = q.headers.host.split(':')[0];
  seen.push({ host, path: u.pathname, cookie: q.headers.cookie || '', gpc: q.headers['sec-gpc'] });
  const html = b => { r.writeHead(200, { 'content-type': 'text/html', 'set-cookie': `c_${host.split('.')[0]}=1; Path=/` }); r.end(b); };
  if (u.pathname === '/datei.zip') { r.writeHead(200, { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="datei.zip"' }); return r.end('PK-test'); }
  if (u.pathname === '/redir') { r.writeHead(302, { location: '/zwei' }); return r.end(); }
  if (u.pathname === '/pixel') { r.writeHead(200, { 'content-type': 'image/gif', 'set-cookie': 'drei=1' }); return r.end(); }
  if (u.pathname === '/lang') return html('<title>Lang</title><h1>Lang</h1><p>Wattwurm</p><p style="height:3000px">x</p><p>Wattwurm</p>');
  html(`<title>Seite ${u.pathname}</title><h1>${u.pathname}</h1><div class="adsbygoogle" id="werbung" style="height:90px">Anzeige</div><a id=l href="/zwei">Link</a> <a id=neu target=_blank href="/drei">Neu</a> <a id=dl href="/datei.zip">Datei</a>`);
}).listen(0, '127.0.0.1');

runApp(58000, async d => {
  const { port } = server.address(), A = `http://a.example:${port}`, B = `http://b.example:${port}`;
  const set = c => d.js(`const {store,applySettings}=await import('priel://app/src/ui/store.js');${c};applySettings();await new Promise(r=>setTimeout(r,60))`);
  await d.shot('1-start');

  // HTTPS zuerst: der Testserver kann kein TLS, also muss die Warnseite kommen
  await d.go(A + '/eins');
  check('HTTPS zuerst: unverschlüsselte Seite wird nicht geladen', await d.until(`!document.querySelector('#fail').hidden`) && !seen.some(s => s.path === '/eins'), await d.title());
  await d.shot('2-https');
  await d.button('Ohne Verschlüsselung öffnen');
  await wait(100);
  await d.button('Öffnen');
  check('Nach Bestätigung lädt die Seite', await d.loaded('Seite /eins', 15000), await d.title()); // erste Verbindung nach dem Start kann dauern
  check('Warnung „Nicht sicher“', (await d.text('#b-lock')) === 'Nicht sicher');
  check('GPC-Signal wird gesendet', seen.find(s => s.path === '/eins')?.gpc === '1');
  check('Seite sieht Chromium, nicht Electron', !/electron|priel/i.test(await d.page('navigator.userAgent')) && await d.page('typeof require + typeof process + typeof native') === 'undefinedundefinedundefined');
  await set('store.settings.shields.https=false');

  // Navigation
  await d.page(`document.querySelector('#l').click()`);
  check('Link', await d.loaded('Seite /zwei'));
  await d.go(A + '/redir'); await wait(300);
  await d.go(A + '/vier'); await d.loaded('Seite /vier');
  await d.click('#b-back'); check('Zurück 1', await d.loaded('Seite /zwei'), await d.title());
  await d.click('#b-back'); await wait(500); await d.click('#b-back');
  check('Zurück bis zum Anfang', await d.loaded('Seite /eins', 15000), await d.title()); // erste Verbindung nach dem Start kann dauern
  await d.click('#b-fwd'); check('Vorwärts', await d.loaded('Seite /zwei'));
  await d.page(`document.querySelector('#neu').click()`);
  check('Neuer Tab aus Seite', await d.until(`document.querySelectorAll('.tab').length===2`));
  await d.key('w', ['control']); await wait(200);

  // Schutz
  await d.go(A + '/eins'); await d.loaded('Seite /eins');
  const load = u => d.page(`fetch(${JSON.stringify(u)},{mode:'no-cors'}).then(()=>'geladen',()=>'blockiert')`);
  check('Werbung blockiert', await load('https://securepubads.g.doubleclick.net/tag/js/gpt.js') === 'blockiert');
  check('Tracker blockiert', await load('https://www.google-analytics.com/analytics.js') === 'blockiert');
  check('Zähler am Schild', await d.until(`document.querySelector('#b-shield span')?.textContent==='2'`), await d.text('#b-shield'));
  check('Werbefläche ausgeblendet', await d.page(`getComputedStyle(document.querySelector('#werbung')).display`) === 'none');
  await d.click('#b-shield'); check('Schild zeigt Details', (await d.text('#pop')).includes('2 Anfragen blockiert')); await d.shot('3-schild');
  await d.page(`fetch('${B}/setz',{mode:'no-cors',credentials:'include'}).then(()=>1)`);
  await d.page(`fetch('${B}/pixel',{mode:'no-cors',credentials:'include'}).then(()=>1)`);
  await d.page(`fetch('${B}/pixel2',{mode:'no-cors',credentials:'include'}).then(()=>1)`);
  check('Drittanbieter bekommen keine Cookies', seen.find(s => s.path === '/pixel2')?.cookie === '');
  check('Erstanbieter behalten Cookies', /c_a=1/.test(await d.page('document.cookie')));
  const bad = readFileSync(new URL('../vendor/filters/urlhaus.txt', import.meta.url), 'utf8').split(/\r?\n/).find(l => /^[a-z][\w.-]+\.[a-z]+$/.test(l));
  await d.go('http://' + bad + '/x');
  check('Schadseite gestoppt', await d.until(`document.querySelector('#fail h1')?.textContent.includes('Schadsoftware')`), bad);
  await d.shot('4-schadseite');
  await d.button('Zurück'); check('Zurück von der Warnung', await d.loaded('Seite /eins', 15000), await d.title()); // erste Verbindung nach dem Start kann dauern
  await d.click('#b-shield'); await d.click('#pop .switch'); await wait(1200);
  check('Schutz pro Website abschaltbar', await d.page(`getComputedStyle(document.querySelector('#werbung')).display`) !== 'none');
  await d.click('#b-shield'); await d.click('#pop .switch'); await wait(500);

  // Berechtigungen (nur sichere Herkunft: 127.0.0.1)
  await d.go(`http://127.0.0.1:${port}/rechte`); await d.loaded('Seite /rechte');
  const ask = d.page(`Notification.requestPermission()`);
  check('Website muss fragen', await d.until(`!document.querySelector('#askbar').hidden`)); await d.shot('5-berechtigung');
  await d.button('Blockieren'); check('Blockiert', await ask === 'denied', await ask);
  check('Gemerkt', JSON.parse(readFileSync(path.join(userData, 'priel.json'), 'utf8') || '{}') && await d.js(`return (await import('priel://app/src/ui/store.js')).store.settings.perms['127.0.0.1'].notifications`) === false);
  check('USB und Ähnliches bleibt gesperrt', await d.page(`navigator.usb?navigator.usb.requestDevice({filters:[]}).then(()=>'ja',()=>'nein'):'nein'`) === 'nein');

  // Downloads
  await d.page(`document.querySelector('#dl').click()`);
  check('Download fertig', await d.until(`document.querySelector('#panel')?.innerText.includes('datei.zip') && document.querySelector('#panel [title="Öffnen"]')`), await d.text('#panel'));
  const f = path.join(userData, 'dl/datei.zip');
  check('Datei gespeichert und als „aus dem Internet“ markiert', readFileSync(f, 'utf8') === 'PK-test' && existsSync(f + ':Zone.Identifier') && readFileSync(f + ':Zone.Identifier', 'utf8').includes('ZoneId=3'));
  await d.page(`document.querySelector('#dl').click()`);
  for (let i = 0; i < 40 && !existsSync(path.join(userData, 'dl/datei (1).zip')); i++) await wait(100);
  check('Zweiter Download überschreibt nichts', existsSync(path.join(userData, 'dl/datei (1).zip')));
  await d.shot('6-downloads');
  await d.key('j', ['control']);

  // Suche auf der Seite
  await d.go(A + '/lang'); await d.loaded('Lang');
  await d.key('f', ['control']); await d.js(`const i=document.querySelector('#find input');i.value='Wattwurm';i.dispatchEvent(new Event('input'))`);
  check('Suche auf der Seite', await d.until(`/ 2$/.test(document.querySelector('#find span').textContent)`), await d.text('#find'));
  await d.click('#find .no');

  // Erweiterung aus ZIP
  const zip = path.join(userData, 'erw.zip');
  writeFileSync(zip, zipSync({
    'manifest.json': strToU8(JSON.stringify({ manifest_version: 3, name: 'Testhilfe', version: '1.0', permissions: ['storage', 'tabs'], action: { default_popup: 'p.html' }, content_scripts: [{ matches: ['<all_urls>'], js: ['c.js'] }], background: { service_worker: 'b.js' } })),
    'c.js': strToU8(`document.documentElement.dataset.erw='an'`), 'b.js': strToU8(''), 'p.html': strToU8('<title>Popup</title><p style="width:200px">Hallo</p><script src=p.js></script>'), 'p.js': strToU8(`chrome.tabs.query({active:true,currentWindow:true},t=>document.title='Tab '+t[0]?.url)`),
  }));
  answerDialog(zip);
  await d.go('priel://settings/ext'); await wait(300);
  await d.button('Datei wählen');
  check('Berechtigungen vor der Installation', await d.until(`document.querySelector('#dlg').open && document.querySelector('#dlg').innerText.includes('alle Daten auf allen Websites')`), await d.text('#dlg'));
  await d.shot('7-erweiterung');
  await d.button('Hinzufügen');
  check('Erweiterung in der Leiste', await d.until(`document.querySelector('#exts button')`), await d.text('#dlg'));
  await d.go(A + '/fuenf'); await d.loaded('Seite /fuenf');
  check('Erweiterung wirkt auf Seiten', await d.page('document.documentElement.dataset.erw') === 'an');

  await d.click('#exts button');
  const { webContents } = await import('electron');
  let pop; for (let i = 0; i < 50 && !(pop = webContents.getAllWebContents().find(w => w.getURL().endsWith('/p.html') && /^Tab http/.test(w.getTitle()))); i++) await wait(100);
  check('Popup der Erweiterung kennt den Tab', pop?.getTitle() === `Tab ${A}/fuenf`, pop?.getTitle());

  // Einstellungen: jede Seite zeichnen
  for (const s of ['general', 'privacy', 'perms', 'vpn', 'tor', 'profiles', 'ext', 'data', 'about']) {
    await d.go('priel://settings/' + s);
    check('Einstellungen: ' + s, await d.until(`document.querySelector('#settings [aria-current]') && document.querySelectorAll('#settings .body > *').length > 1 && !document.querySelector('#settings').hidden`));
    await wait(80); await d.shot('s-' + s);
  }
  await d.button('Lizenzen'); check('Lizenztexte lesbar', await d.until(`document.querySelector('#settings pre')?.textContent.length > 20000`), (await d.text('#settings pre')).slice(0, 100));
  await d.button('Datenschutz'); check('Datenschutzhinweise lesbar', await d.until(`document.querySelector('#settings pre')?.textContent.includes('Filterlisten')`));

  // Eigene Engine bleibt als Zusatz
  await set('store.settings.labs=true');
  await d.go(A + '/sechs'); await d.loaded('Seite /sechs');
  await d.click('#b-engine');
  check('Priel-Engine zuschaltbar', await d.until(`document.querySelector('#b-engine').textContent==='Priel' && !document.querySelector('#page').hidden && !document.querySelector('.tab.load')`));
});
