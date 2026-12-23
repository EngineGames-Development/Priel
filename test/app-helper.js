// Gemeinsame Helfer für die Durchläufe in der echten App. Jeder Lauf nutzt ein eigenes, temporäres Profil.
import { app, BrowserWindow, dialog } from 'electron';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const wait = ms => new Promise(r => setTimeout(r, ms));
// Profile früherer Läufe wegräumen. Ein laufender Test ist nie älter als eine Stunde.
for (const n of readdirSync(tmpdir())) if (n.startsWith('priel-test-')) try { const f = path.join(tmpdir(), n); if (Date.now() - statSync(f).mtimeMs > 36e5) rmSync(f, { recursive: true, force: true }); } catch { /* noch benutzt */ }
export const userData = mkdtempSync(path.join(tmpdir(), 'priel-test-'));
app.setPath('userData', userData);
app.setPath('downloads', (mkdirSync(path.join(userData, 'dl')), path.join(userData, 'dl')));
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.example 127.0.0.1');
// Fenster laufen außerhalb des Bildschirms und nehmen niemandem den Fokus.
for (const f of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) app.commandLine.appendSwitch(f);
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive;
app.on('browser-window-created', (_e, w) => { w.setSkipTaskbar(true); w.setPosition(-6000, 0); });
const out = process.env.SHOTS;
if (out) mkdirSync(out, { recursive: true });

export function check(name, ok, extra = '') { if (!ok) throw new Error(`${name}  ${typeof extra === 'string' ? extra : JSON.stringify(extra)}`); console.log('ok   ' + name); }
export const answerDialog = file => { dialog.showOpenDialog = async () => ({ canceled: !file, filePaths: file ? [file] : [] }); };

export function drive(win) {
  const wc = win.webContents;
  wc.on('console-message', e => { if (e.level === 'error') console.log('  [ui]', e.message.slice(0, 300)); });
  // Hängt ein Aufruf, soll der Test sagen, welcher.
  const js = c => { let t; return Promise.race([wc.executeJavaScript(`(async()=>{${c}})()`, true), new Promise((_, no) => { t = setTimeout(() => no(new Error('Aufruf hängt: ' + c.slice(0, 160))), 12000); })]).finally(() => clearTimeout(t)); };
  const until = async (c, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms;) { if (await js(`return !!(${c})`).catch(() => false)) return true; await wait(60); } return false; };
  const d = {
    win, wc, js, until,
    shot: async n => { if (out) { await wait(400); writeFileSync(path.join(out, n + '.png'), (await wc.capturePage()).toPNG()); } },
    key: (k, mods = []) => { for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: k, modifiers: mods }); },
    go: u => js(`const u=document.querySelector('#url');u.focus();u.value=${JSON.stringify(u)};u.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`),
    title: () => js(`return document.querySelector('.tab[aria-selected=true] .t').textContent`),
    page: c => js(`return document.querySelector('webview:not(.off)').executeJavaScript(${JSON.stringify(c)}, true)`),
    click: s => js(`document.querySelector(${JSON.stringify(s)}).click()`),
    button: t => js(`const b=[...document.querySelectorAll('button')].filter(b=>b.offsetParent&&b.textContent.trim()===${JSON.stringify(t)}).at(-1);if(!b)throw new Error('Knopf fehlt: '+${JSON.stringify(t)});b.click()`),
    loaded: async (t, ms) => (await until(`document.querySelector('.tab[aria-selected=true] .t').textContent === ${JSON.stringify(t)} && !document.querySelector('.tab[aria-selected=true].load')`, ms)),
    text: s => js(`return document.querySelector(${JSON.stringify(s)})?.innerText || ''`),
  };
  return d;
}

/** Führt run aus und nennt alle Namen, die Chromium dabei wirklich beim DNS abgefragt hat. */
export async function dnsDuring(run) {
  const { netLog } = await import('electron'), file = path.join(userData, 'net.json');
  await netLog.startLogging(file); try { await run(); } finally { await netLog.stopLogging(); }
  const log = JSON.parse(readFileSync(file, 'utf8')), T = log.constants.logEventTypes, jobs = new Set([T.HOST_RESOLVER_MANAGER_JOB, T.HOST_RESOLVER_SYSTEM_TASK, T.HOST_RESOLVER_DNS_TASK, T.DNS_TRANSACTION]);
  return [...new Set(log.events.filter(e => jobs.has(e.type)).map(e => String(e.params?.host || e.params?.hostname || '')).filter(Boolean))];
}

export async function nextWindow(run) {
  const before = new Set(BrowserWindow.getAllWindows());
  await run?.();
  for (let i = 0; i < 300; i++) { const w = BrowserWindow.getAllWindows().find(x => !before.has(x)); if (w) { const d = drive(w); if (await d.until(`document.querySelectorAll('.dial').length && document.querySelector('.tab')`)) return d; } await wait(50); }
  throw new Error('Fenster erscheint nicht');
}

export function runApp(limit, run) {
  setTimeout(() => { console.log('FAIL Zeitlimit'); app.exit(1); }, limit);
  // Nicht auf oberster Ebene warten: Electron wird erst nach dem Einstiegsmodul "ready".
  import('../src/main/main.js').then(() => app.whenReady()).then(() => nextWindow()).then(async d => {
    try { await run(d); console.log('FERTIG'); app.exit(0); } catch (e) { console.log('FAIL', e.message); await d.shot('fehler-' + path.basename(process.argv[1] || '', '.js')).catch(() => {}); app.exit(1); }
  });
}
