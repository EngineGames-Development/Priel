// Tor: echte Verbindung (braucht Internet)
import { runApp, check, nextWindow, wait, dnsDuring } from './app-helper.js';
runApp(230000, async d => {
  const t = await nextWindow(() => d.js('native.windowTor()'));
  await t.shot('t-verbindet');
  await t.go('https://check.torproject.org/');
  check('Tor verbindet', await t.until(`document.querySelector('#kind').textContent==='Tor'`, 125000), await t.text('#kind'));
  check('Tor-Projekt bestätigt: Verbindung läuft über Tor', await t.until(`document.querySelector('.tab[aria-selected=true] .t').textContent.includes('Congratulations')`, 30000), await t.title());
  await t.shot('t-tor');
  // ONION=adresse.onion prüft nur diese eine Seite.
  if (process.env.ONION) { await t.go(process.env.ONION); await wait(1500); await t.until(`!document.querySelector('.tab.load')`, 90000); await wait(1500); await t.shot('t-onion2'); return console.log('ONION', await t.title(), '|', (await t.text('#fail')).replace(/\s+/g, ' '), '|', await t.js(`return document.querySelector('#url').value`)); }
  const asked = await dnsDuring(async () => {
    await t.go('duckduckgogg42xjoc72x3sjasowoarfbgcmvfimaftt6twagswzczad.onion');
    check('.onion-Seite lädt', await t.until(`document.querySelector('.tab[aria-selected=true] .t').textContent.startsWith('DuckDuckGo')`, 95000), await t.title() + await t.text('#fail'));
    check('.onion gilt als verschlüsselt', !(await t.text('#b-lock')).includes('Nicht sicher')); await t.shot('t-onion');
  });
  check('Tor-Fenster fragt keinen Namen beim DNS ab', !asked.some(h => /onion|duckduckgo|facebook/.test(h)), asked); console.log('DNS:', asked.join(' ') || 'keine');
  const direct = await d.js(`return new TextDecoder().decode((await native.fetch({url:'https://check.torproject.org/api/ip'})).body)`);
  check('Normales Fenster läuft weiter direkt', JSON.parse(direct).IsTor === false);
  t.win.close(); await wait(600);
  check('Tor endet mit dem letzten Fenster', (await d.js('return native.tor()')).state === 'off');
});
