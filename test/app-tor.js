// Tor: echte Verbindung (braucht Internet)
import { runApp, check, nextWindow, wait } from './app-helper.js';
runApp(170000, async d => {
  const t = await nextWindow(() => d.js('native.windowTor()'));
  await t.shot('t-verbindet');
  await t.go('https://check.torproject.org/');
  check('Tor verbindet', await t.until(`document.querySelector('#kind').textContent==='Tor'`, 125000), await t.text('#kind'));
  check('Tor-Projekt bestätigt: Verbindung läuft über Tor', await t.until(`document.querySelector('.tab[aria-selected=true] .t').textContent.includes('Congratulations')`, 30000), await t.title());
  await t.shot('t-tor');
  const direct = await d.js(`return new TextDecoder().decode((await native.fetch({url:'https://check.torproject.org/api/ip'})).body)`);
  check('Normales Fenster läuft weiter direkt', JSON.parse(direct).IsTor === false);
  t.win.close(); await wait(600);
  check('Tor endet mit dem letzten Fenster', (await d.js('return native.tor()')).state === 'off');
});
