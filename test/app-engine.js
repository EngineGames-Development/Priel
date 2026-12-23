// Die eigene Engine in der echten App. SITES="a.de b.de" macht stattdessen Bilder dieser Seiten (SHOTS=Ordner).
import { app } from 'electron';
import { runApp, check, wait } from './app-helper.js';

const HTML = {
  'https://seite.example/': `<!DOCTYPE html><title>Technik</title><style>body{margin:0;font:16px sans-serif}</style>
<canvas id=c width=200 height=100 style="position:absolute;left:0;top:0"></canvas>
<x-karte style="position:absolute;left:0;top:120px"><b>Inhalt</b></x-karte>
<iframe src="https://rahmen.example/" style="position:absolute;left:300px;top:0;width:200px;height:100px;border:0"></iframe>
<div id=app style="position:absolute;left:300px;top:120px"></div>
<script>
const g = document.getElementById('c').getContext('2d'); let n = 0;
const l = g.createLinearGradient(0, 0, 200, 0); l.addColorStop(0, '#f00'); l.addColorStop(1, '#00f'); g.fillStyle = l; g.fillRect(0, 0, 200, 50);
g.fillStyle = 'lime'; g.beginPath(); g.arc(100, 75, 20, 0, 7); g.fill();
const px = g.getImageData(100, 75, 1, 1).data.join();
(function lauf() { n++; g.fillStyle = 'black'; g.fillRect(n % 200, 95, 1, 5); requestAnimationFrame(lauf); })();
customElements.define('x-karte', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<style>:host{display:block;width:200px;height:60px;background:rgb(0,128,0)} ::slotted(b){color:white}</style><slot></slot>'; } });
const zeige = () => { document.getElementById('app').textContent = 'Ansicht ' + location.pathname; document.title = 'Ansicht ' + location.pathname; }; addEventListener('popstate', zeige);
setTimeout(() => { history.pushState({}, '', '/zwei'); zeige(); }, 300);
setInterval(() => { document.body.dataset.stand = px + '|' + n; }, 100);
</script>`,
  'https://rahmen.example/': '<body style="margin:0;background:rgb(255,200,0)"><button style="position:absolute;left:10px;top:10px;width:100px;height:40px" onclick="document.body.style.background=\'rgb(200,0,255)\'">Los</button>',
};

const PRE = `const {store,applySettings}=await import('priel://app/src/ui/store.js');const {active,step}=await import('priel://app/src/ui/app.js');`;

runApp(process.env.SITES ? 85000 : 40000, async d => {
  const raw = d.js;
  const js = c => raw(PRE + c);
  const until = async (c, ms) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await js(`return !!(${c})`).catch(() => false)) return true; await wait(80); } return false; };
  d.win.setContentSize(1280, 860);
  await wait(500);
  await js('store.settings.labs=true;applySettings()');
  const open = async u => {
    const h = new URL(u).host.replace(/^www\./, '');
    await js(`(store.settings.hosts??={})[${JSON.stringify(h)}]='priel'`);
    await d.go(u);
  };
  if (process.env.SITES) {
    for (const s of process.env.SITES.split(/\s+/)) {
      const u = /^https?:/.test(s) ? s : 'https://' + s;
      await open(u);
      await until(`active.engine==='priel' && active.page?.ready==='complete' && !active.loading`, 14000);
      await wait(2500);
      console.log(s, await js(`const p=active.page;return JSON.stringify({engine:active.engine,titel:p?.title,ops:p?.list.ops.length,frames:p?.frames.size,fehlt:p?.missing(),fehler:p?.console.filter(c=>c.level==='error').slice(0,4).map(c=>c.text.split('\\n').slice(0,2).join(' ').slice(0,200)),ms:Math.round(p?.metrics.script)})`));
      await d.shot(new URL(u).host.replace(/^www\./, ''));
    }
    return;
  }
  const { session } = await import('electron');
  await open('https://seite.example/');
  check('Seite läuft in der Priel-Engine', await until(`active.engine==='priel' && active.page?.ready==='complete' && active.title.startsWith('Ansicht')`, 12000), await js(`return [active.engine, active.page?.ready, active.title, active.page?.console.map(c=>c.text)]`));
  await wait(300);
  const at = (x, y) => js(`const c=document.querySelector('#page'),s=devicePixelRatio;return [...c.getContext('2d').getImageData(${x}*s,${y}*s,1,1).data].slice(0,3).join()`);
  const near = (a, b) => a.split(',').every((v, i) => Math.abs(v - b[i]) < 12);
  check('Canvas: Verlauf', near(await at(3, 20), [251, 0, 4]) && near(await at(196, 20), [5, 0, 250]), [await at(3, 20), await at(196, 20)]);
  check('Canvas: Kreis', near(await at(100, 75), [0, 255, 0]), await at(100, 75));
  const stand = () => js(`return active.page.doc.body.get('data-stand')`), a = await stand(); await wait(500); const b = await stand();
  check('Canvas: Pixel lesen und Bildschleife', a.startsWith('0,255,0,255|') && +b.split('|')[1] > +a.split('|')[1] + 5, [a, b]);
  check('Eigenes Element mit Shadow DOM', near(await at(150, 150), [0, 128, 0]), await at(150, 150));
  check('Rahmen', near(await at(450, 80), [255, 200, 0]), await at(450, 80));
  const [bx, by] = await js(`const r=document.querySelector('#page').getBoundingClientRect();return [r.x+350,r.y+30]`);
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp']) d.wc.sendInputEvent({ type, x: Math.round(bx), y: Math.round(by), button: 'left', clickCount: 1 });
  await wait(300);
  check('Klick im Rahmen', near(await at(450, 80), [200, 0, 255]), await at(450, 80));
  await js(`globalThis.uid=active.page.uid; step(active,-1)`); await wait(200);
  check('Zurück in der Seite ohne Neuladen', await js(`return active.page.uid===globalThis.uid && active.title==='Ansicht /'`), await js('return active.title'));
  check('Keine Fehler im Skript', await js(`return !active.page.console.some(c=>c.level==='error')`), await js('return active.page.console.map(c=>c.text)'));
  await d.shot('technik');
});
if (!process.env.SITES) app.on('session-created', s => s.protocol.handle('https', q => new Response(HTML[q.url] || '', { status: HTML[q.url] ? 200 : 404, headers: { 'content-type': 'text/html; charset=utf-8' } })));
