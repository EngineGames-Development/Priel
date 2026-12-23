// Läuft in jeder Website, getrennt vom Code der Seite (isolierte Welt): Schutz vor Wiedererkennung und Passwortfelder.
const { ipcRenderer, contextBridge } = require('electron');

if (/^(https?|about|blob|data):$/.test(location.protocol)) {
  const top = window.top === window;
  const cfg = ipcRenderer.sendSync('page:init', { host: location.hostname, top });
  if (cfg?.seed) try { contextBridge.executeInMainWorld({ func: farble, args: [cfg.seed, !!cfg.tor] }); } catch { /* Seite ohne Skripte */ }
  if (cfg?.pw && top) passwords();
}

/** Verändert Messwerte, an denen Tracker Geräte wiedererkennen, je Website und Sitzung anders. Läuft in der Welt der Seite. */
function farble(seed, tor) {
  const { apply, getOwnPropertyDescriptor: desc, defineProperty: def } = { apply: Reflect.apply, getOwnPropertyDescriptor: Object.getOwnPropertyDescriptor, defineProperty: Object.defineProperty };
  const P = Proxy, U8 = Uint8Array, imul = Math.imul, floor = Math.floor;
  const gen = s => () => { s = s + 0x6D2B79F5 | 0; let t = imul(s ^ s >>> 15, 1 | s); t = t + imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const rnd = gen(seed);
  // Ein Proxy auf die echte Funktion sieht für toString() weiter wie eingebauter Code aus.
  const wrap = (o, k, f) => { const d = o && desc(o, k); if (!d || !d.configurable) return; const w = d.get ? 'get' : 'value'; d[w] = new P(d[w], { apply: (t, self, args) => f(t, self, args) }); def(o, k, d); };
  const noise = px => {
    let h = seed;
    for (let i = 0; i < px.length; i += 97) h = imul(h ^ px[i], 16777619);
    const r = gen(h), n = px.length >> 2;
    for (let k = Math.min(400, Math.max(4, n >> 5)); k-- > 0;) { const i = floor(r() * n) * 4; if (px[i + 3]) px[i + floor(r() * 3)] ^= 1; }
  };
  const C2 = globalThis.CanvasRenderingContext2D?.prototype, HC = globalThis.HTMLCanvasElement?.prototype, OC = globalThis.OffscreenCanvas?.prototype, O2 = globalThis.OffscreenCanvasRenderingContext2D?.prototype;
  const read = C2?.getImageData, put = C2?.putImageData, image = C2?.drawImage, ctxOf = HC?.getContext, make = Document.prototype.createElement;
  const oRead = O2?.getImageData, oPut = O2?.putImageData, oDraw = O2?.drawImage, oCtx = OC?.getContext, OCan = globalThis.OffscreenCanvas;
  const copy = c => {
    try {
      if (!c.width || !c.height || c.width * c.height > 4e6) return c;
      const off = OCan && c instanceof OCan, n = off ? new OCan(c.width, c.height) : apply(make, document, ['canvas']);
      n.width = c.width; n.height = c.height;
      const x = apply(off ? oCtx : ctxOf, n, ['2d']);
      apply(off ? oDraw : image, x, [c, 0, 0]);
      const d = apply(off ? oRead : read, x, [0, 0, n.width, n.height]);
      noise(d.data); apply(off ? oPut : put, x, [d, 0, 0]);
      return n;
    } catch { return c; }
  };
  for (const p of [C2, O2]) wrap(p, 'getImageData', (t, s, a) => { const d = apply(t, s, a); if (d.data instanceof Uint8ClampedArray) noise(d.data); return d; });
  for (const k of ['toDataURL', 'toBlob']) wrap(HC, k, (t, s, a) => apply(t, copy(s), a));
  wrap(OC, 'convertToBlob', (t, s, a) => apply(t, copy(s), a));
  for (const G of [globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext]) {
    wrap(G?.prototype, 'getParameter', (t, s, a) => { const v = apply(t, s, a); return v && a[0] === 37445 ? 'Google Inc. (Intel)' : v && a[0] === 37446 ? 'ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)' : v; });
    wrap(G?.prototype, 'readPixels', (t, s, a) => { const r = apply(t, s, a); if (a[6] instanceof U8) noise(a[6]); return r; });
  }
  const f = 1 + (rnd() - 0.5) * 2e-4, seen = new WeakSet();
  wrap(globalThis.AudioBuffer?.prototype, 'getChannelData', (t, s, a) => { const d = apply(t, s, a); if (!seen.has(d)) { seen.add(d); for (let i = 0; i < d.length; i++) d[i] *= f; } return d; });
  wrap(globalThis.AudioBuffer?.prototype, 'copyFromChannel', (t, s, a) => { apply(t, s, a); for (let i = 0; i < a[0].length; i++) a[0][i] *= f; });
  for (const k of ['getFloatFrequencyData', 'getFloatTimeDomainData']) wrap(globalThis.AnalyserNode?.prototype, k, (t, s, a) => { apply(t, s, a); for (let i = 0; i < a[0].length; i++) a[0][i] *= f; });
  const cores = tor ? 4 : [4, 6, 8, 12][floor(rnd() * 4)], mem = tor ? 8 : [4, 8][floor(rnd() * 2)];
  wrap(Navigator.prototype, 'hardwareConcurrency', (t, s, a) => { apply(t, s, a); return cores; });
  wrap(Navigator.prototype, 'deviceMemory', (t, s, a) => { apply(t, s, a); return mem; });
  if (tor) {
    const size = k => floor(window[k] / (k === 'innerWidth' ? 200 : 100)) * (k === 'innerWidth' ? 200 : 100);
    for (const k of ['width', 'availWidth']) wrap(Screen.prototype, k, () => size('innerWidth'));
    for (const k of ['height', 'availHeight']) wrap(Screen.prototype, k, () => size('innerHeight'));
  }
}

function passwords() {
  const TEXT = 'input:not([type]),input[type=text],input[type=email],input[type=tel]';
  const seen = e => { const r = e.getBoundingClientRect(); return r.width > 20 && r.height > 8 && getComputedStyle(e).visibility !== 'hidden' && !e.disabled; };
  const auto = e => (e.getAttribute('autocomplete') || '').toLowerCase();
  const all = (root, q) => [...root.querySelectorAll(q)].filter(seen);
  const scope = e => { if (e.form) return e.form; let n = e.parentElement; while (n && n !== document.body && !n.querySelector('input[type=password]')) n = n.parentElement; return n || document.body; };
  /** Benutzername: ausdrücklich gekennzeichnet, sonst das letzte Textfeld vor dem Passwort. */
  const fields = root => {
    const pw = all(root, 'input[type=password]'), text = all(root, TEXT);
    const user = text.find(e => /username|email/.test(auto(e))) || text.filter(e => pw[0] && e.compareDocumentPosition(pw[0]) & 4).at(-1) || null;
    return { pw, user };
  };
  let current = null, filling = false;
  const tell = e => {
    if (filling || !(e instanceof HTMLInputElement)) return;
    const f = fields(scope(e)), isUser = e === f.user && (f.pw.length || /username|email/.test(auto(e)));
    if (e.type !== 'password' && !isUser) return;
    const fresh = f.pw.length > 1 || f.pw.some(p => /new-password/.test(auto(p)));
    const r = e.getBoundingClientRect();
    current = e;
    ipcRenderer.send('page:field', { x: r.x, y: r.y, w: r.width, h: r.height, fresh: fresh && e.type === 'password' });
  };
  const gone = () => { if (current) ipcRenderer.send('page:field', null); };
  addEventListener('focusin', e => { if (e.isTrusted) tell(e.target); }, true);
  addEventListener('pointerdown', e => { if (e.isTrusted && e.target === document.activeElement) tell(e.target); }, true);
  addEventListener('scroll', gone, true);
  addEventListener('input', e => { if (e.isTrusted) gone(); }, true);
  addEventListener('blur', e => { if (e.target === window) return; gone(); }, true);

  const set = (e, v) => { e.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, v); for (const n of ['input', 'change']) e.dispatchEvent(new Event(n, { bubbles: true })); };
  ipcRenderer.on('page:fill', (_e, d) => {
    if (d.origin !== location.origin || !current?.isConnected) return;
    const f = fields(scope(current));
    filling = true;
    if (d.user && f.user && !d.fresh) set(f.user, d.user);
    for (const p of d.fresh ? f.pw.filter((x, i) => !(i === 0 && f.pw.length > 2) && !/current-password/.test(auto(x))) : f.pw.slice(0, 1)) set(p, d.pass);
    filling = false;
  });

  // Anmeldung merken. Angeboten wird das Speichern erst, wenn die Seite danach weitergeht oder das Feld verschwindet.
  let watch = 0;
  const grab = from => {
    const f = fields(from), v = f.pw.filter(p => p.value);
    if (!v.length) { if (f.user?.value && /username|email/.test(auto(f.user))) ipcRenderer.send('page:user', f.user.value); return; }
    const p = v.find(x => /new-password/.test(auto(x))) || (v.length === 1 ? v[0] : v.length === 2 && v[0].value === v[1].value ? v[0] : v[1]);
    ipcRenderer.send('page:login', { user: f.user?.value || '', pass: p.value });
    clearInterval(watch);
    const end = Date.now() + 9000;
    watch = setInterval(() => { if (!p.isConnected || !seen(p)) { clearInterval(watch); ipcRenderer.send('page:login-done'); } else if (Date.now() > end) clearInterval(watch); }, 400);
  };
  addEventListener('submit', e => { if (e.isTrusted) grab(e.target); }, true);
  addEventListener('click', e => { const b = e.isTrusted && e.target.closest?.('button,input[type=submit],[role=button]'); if (b && document.querySelector('input')) grab(b.form || scope(b)); }, true);
  addEventListener('keydown', e => { if (e.isTrusted && e.key === 'Enter' && e.target instanceof HTMLInputElement) grab(scope(e.target)); }, true);
}
