// Tor und VPN: startet die mitgelieferten Programme und stellt je einen lokalen SOCKS5-Zugang bereit.
import { Helper } from './helper.js';
import { createServer } from 'node:net';
import http from 'node:http';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import path from 'node:path';

export const freePort = () => new Promise((ok, no) => { const s = createServer().on('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

const getText = url => new Promise(ok => { const q = http.get(url, { timeout: 900 }, r => { let s = ''; r.on('data', b => { s += b; }).on('end', () => ok(s)); }); q.on('error', () => ok('')).on('timeout', () => q.destroy()); });

class Tunnel extends EventEmitter {
  state = 'off'; // off | connecting | on | error
  progress = 0;
  error = '';
  child = null;
  /** Der Port steht vor dem Start fest. Bis der Tunnel läuft, scheitern Verbindungen, statt ihn zu umgehen. */
  reserve() { return this.port ??= freePort(); }
  set(state, extra = {}) { Object.assign(this, { state }, extra); this.emit('change', this.status()); }
  status() { return { state: this.state, progress: this.progress, error: this.error }; }
  stop() { const c = this.child; this.child = null; clearInterval(this.timer); clearTimeout(this.slow); c?.kill(); this.set('off', { progress: 0, error: '' }); }
  run(exe, args, onLine) {
    const c = this.child = new Helper(exe, args);
    let last = '';
    c.on('data', b => { if (this.child === c) for (const l of b.split(/\r?\n/)) if (l.trim()) { last = l; onLine(l); } });
    c.on('error', e => { if (this.child === c) { this.child = null; this.set('error', { error: e.message }); } });
    c.on('exit', () => { if (this.child === c) { this.child = null; clearInterval(this.timer); this.set('error', { error: last.slice(0, 300) || 'Das Programm wurde beendet.' }); } });
    return c;
  }
}

export class Tor extends Tunnel {
  bridge = false;
  mode = 'auto'; // auto | on | off
  constructor(exe, dir) { super(); this.exe = exe; this.dir = dir; }
  status() { return { ...super.status(), bridge: this.bridge, mode: this.mode }; }
  /** Wechselt auf eine Brücke. Der lokale Port bleibt, offene Fenster merken davon nichts. */
  viaBridge() {
    if (this.bridge || this.mode === 'off' || !this.child) return;
    const c = this.child; this.child = null; clearTimeout(this.slow);
    this.bridge = true;
    this.set('connecting', { progress: 0, error: '' });
    c.once('exit', () => { if (this.state === 'connecting' && !this.child) this.start().catch(e => this.set('error', { error: e.message })); });
    c.kill();
  }
  async start() {
    if (this.child) return;
    const memo = path.join(this.dir, 'bridge');
    this.bridge ||= this.mode === 'on' || this.mode === 'auto' && await readFile(memo, 'utf8').then(t => Date.now() - +t < 7 * 864e5, () => false);
    if (this.mode === 'off') this.bridge = false;
    const port = await this.reserve();
    await mkdir(this.dir, { recursive: true });
    const rc = path.join(this.dir, 'torrc');
    // Brücken und Übertragungsart stammen unverändert aus dem Paket des Tor Project.
    const lines = this.bridge ? JSON.parse(await readFile(path.join(path.dirname(this.exe), 'bridges.json'), 'utf8')).obfs4 : [];
    await writeFile(rc, lines.length ? ['UseBridges 1', 'ClientTransportPlugin obfs4 exec .\\lyrebird.exe', ...lines.map(b => 'Bridge ' + b)].join('\n') + '\n' : '');
    this.set('connecting', { progress: 0, error: '' });
    // Tor beendet sich selbst, wenn der Browser verschwindet (__OwningControllerProcess).
    this.run(this.exe, ['-f', rc, '--DataDirectory', this.dir, '--SocksPort', `127.0.0.1:${port} IsolateDestAddr`, '--ClientOnly', '1', '--AvoidDiskWrites', '1', '--Log', 'notice stdout', '--__OwningControllerProcess', String(process.pid)], l => {
      // Virenscanner und Firmennetze, die TLS aufbrechen, fallen Tor auf. Das ist gewollt und wird nicht umgangen.
      if (/Link certificate does not match TLS certificate/.test(l) && this.state !== 'on') { if (this.mode !== 'off' && !this.bridge) return this.viaBridge(); this.set('connecting', { error: 'Ein Programm oder Netzwerkfilter öffnet verschlüsselte Verbindungen, zum Beispiel ein Virenscanner mit HTTPS-Prüfung. Tor lehnt solche Verbindungen ab.' }); }
      const m = /Bootstrapped (\d+)%/.exec(l);
      if (m && +m[1] === 100) { clearTimeout(this.slow); if (this.bridge && this.mode === 'auto') writeFile(memo, String(Date.now())).catch(() => {}); }
      if (m) this.set(+m[1] === 100 ? 'on' : 'connecting', { progress: +m[1], ...(+m[1] === 100 ? { error: '' } : {}) });
    });
    // Kommt direkt gar keine Verbindung zustande, hilft oft dieselbe Brücke.
    if (!this.bridge && this.mode === 'auto') this.slow = setTimeout(() => { if (this.state === 'connecting' && this.progress < 25) this.viaBridge(); }, 30000);
  }
}

const KEY = /^[A-Za-z0-9+/]{43}=$/;
/** Liest eine WireGuard-Datei und übernimmt nur bekannte Felder. PostUp-Befehle und Ähnliches fallen weg. */
export function parseWireGuard(text) {
  const want = { interface: ['address', 'privatekey', 'dns', 'mtu'], peer: ['publickey', 'presharedkey', 'endpoint', 'allowedips', 'persistentkeepalive'] };
  const names = { address: 'Address', privatekey: 'PrivateKey', dns: 'DNS', mtu: 'MTU', publickey: 'PublicKey', presharedkey: 'PresharedKey', endpoint: 'Endpoint', allowedips: 'AllowedIPs', persistentkeepalive: 'PersistentKeepalive' };
  const parts = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.replace(/[#;].*$/, '').trim();
    const s = /^\[(\w+)\]$/.exec(l), kv = /^(\w+)\s*=\s*(.+)$/.exec(l);
    if (s) parts.push({ kind: s[1].toLowerCase(), v: {} });
    else if (kv && parts.length) { const k = kv[1].toLowerCase(), v = parts.at(-1).v; if (want[parts.at(-1).kind]?.includes(k)) v[k] = v[k] ? v[k] + ', ' + kv[2] : kv[2]; }
  }
  const i = parts.find(p => p.kind === 'interface')?.v, peers = parts.filter(p => p.kind === 'peer').map(p => p.v);
  if (!i || !peers.length) throw new Error('Das ist keine WireGuard-Datei. Es fehlt [Interface] oder [Peer].');
  if (!KEY.test(i.privatekey || '')) throw new Error('Der private Schlüssel (PrivateKey) fehlt oder ist ungültig.');
  if (!i.address) throw new Error('Die Adresse (Address) fehlt.');
  if (!i.dns) throw new Error('Der DNS-Server (DNS) fehlt. Ohne ihn könnten Adressen außerhalb des VPN aufgelöst werden.');
  for (const p of peers) {
    if (!KEY.test(p.publickey || '')) throw new Error('Der öffentliche Schlüssel (PublicKey) fehlt oder ist ungültig.');
    if (!/^(\[[\da-f:]+\]|[\w.-]+):\d+$/i.test(p.endpoint || '')) throw new Error('Der Server (Endpoint) fehlt oder ist ungültig.');
    p.persistentkeepalive ||= '25';
  }
  for (const v of [i, ...peers]) for (const k in v) if (v[k].includes('$')) throw new Error('Ungültiges Zeichen in ' + names[k] + '.');
  const out = (n, v) => `[${n}]\n${Object.entries(v).map(([k, x]) => `${names[k]} = ${x}`).join('\n')}\n`;
  return { config: [out('Interface', i), ...peers.map(p => out('Peer', p))].join('\n'), server: peers[0].endpoint };
}

export class Vpn extends Tunnel {
  constructor(exe, dir) { super(); this.exe = exe; this.dir = dir; }
  async start(config) {
    if (this.child) this.stop();
    const port = await this.reserve(), info = await freePort();
    await mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, 'run.conf');
    await writeFile(file, `${config}\n[Socks5]\nBindAddress = 127.0.0.1:${port}\n`, { mode: 0o600 });
    this.set('connecting', { error: '' });
    const c = this.run(this.exe, ['-c', file, '-i', `127.0.0.1:${info}`], () => {});
    // Die Datei enthält den privaten Schlüssel: löschen, sobald das Programm sie gelesen hat oder beendet ist.
    let kept = true;
    const drop = () => { if (kept) { kept = false; rm(file, { force: true }).catch(() => {}); } };
    c.on('exit', drop);
    const t0 = Date.now();
    this.timer = setInterval(async () => {
      const m = await getText(`http://127.0.0.1:${info}/metrics`);
      if (this.child !== c) return;
      if (m) drop();
      const last = Math.max(0, ...[...m.matchAll(/last_handshake_time_sec=(\d+)/g)].map(x => +x[1]));
      const live = last && Date.now() / 1000 - last < 200;
      if (live && this.state !== 'on') this.set('on', { error: '' });
      else if (!live && this.state === 'on') this.set('connecting', { error: 'Der VPN-Server antwortet nicht. Solange bleibt der Datenverkehr blockiert.' });
      else if (!live && Date.now() - t0 > 15000 && !this.error) this.set('connecting', { error: 'Der VPN-Server antwortet nicht. Prüfe die Datei oder wähle einen anderen Server.' });
    }, 1000);
  }
}
