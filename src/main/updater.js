// Automatische Updates: Beschreibung laden, Signatur prüfen, Installer laden, Prüfsumme prüfen, beim Beenden installieren.
// Ohne gültige Ed25519-Signatur des eingebauten Schlüssels wird nichts heruntergeladen und nichts gestartet.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { once } from 'node:events';
import path from 'node:path';

const MAX = 600e6;
export function newer(a, b) {
  const p = v => { const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v); if (!m) throw new Error('Unlesbare Versionsnummer.'); return m.slice(1).map(Number); };
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
const sha = async f => { const h = createHash('sha256'); for await (const c of createReadStream(f)) h.update(c); return h.digest('hex'); };

export class Updater extends EventEmitter {
  state = 'idle'; // unset | idle | checking | loading | ready | error
  constructor({ feed, key, version, dir, fetch, run }) { super(); Object.assign(this, { feed, key, version, dir, fetch, run, next: null, error: '', progress: 0, checked: 0 }); if (!feed || !key) this.state = 'unset'; }
  status() { return { state: this.state, version: this.next?.version || '', progress: this.progress, error: this.error, checked: this.checked }; }
  set(state, extra = {}) { Object.assign(this, { state }, extra); this.emit('change', this.status()); }

  async get(name) {
    const r = await this.fetch(this.feed.replace(/\/$/, '') + '/' + name, { cache: 'no-store', credentials: 'omit' });
    if (!r.ok) throw new Error('Die Updatequelle antwortet nicht (' + r.status + ').');
    return r;
  }
  async check() {
    if (['unset', 'checking', 'loading', 'ready'].includes(this.state)) return this.status();
    this.set('checking', { error: '' });
    try {
      const [text, sig] = await Promise.all(['latest.json', 'latest.json.sig'].map(async n => Buffer.from(await (await this.get(n)).arrayBuffer())));
      const key = createPublicKey({ key: Buffer.from(this.key, 'base64'), format: 'der', type: 'spki' });
      if (!verify(null, text, key, Buffer.from(sig.toString().trim(), 'base64'))) throw new Error('Die Signatur des Updates ist ungültig. Es wurde nichts installiert.');
      const m = JSON.parse(text);
      this.checked = Date.now();
      if (!newer(m.version, this.version)) { this.set('idle'); return this.status(); }
      if (!/^[\w-][\w.-]*\.exe$/.test(m.file) || !/^[\da-f]{64}$/.test(m.sha256) || !(m.size > 0 && m.size < MAX)) throw new Error('Die Beschreibung des Updates ist unvollständig.');
      await this.load(m);
    } catch (e) { this.set('error', { error: e.message }); }
    return this.status();
  }
  async load(m) {
    await mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, `Priel-${m.version}.exe`);
    for (const f of await readdir(this.dir)) if (f !== path.basename(file)) await rm(path.join(this.dir, f), { force: true, recursive: true });
    if (!await this.valid(file, m)) {
      this.set('loading', { progress: 0, next: m });
      const r = await this.get(m.file), out = createWriteStream(file + '.part');
      let n = 0;
      try {
        for await (const c of r.body) { n += c.length; if (n > m.size) throw new Error('Das Update ist größer als angekündigt.'); if (!out.write(c)) await once(out, 'drain'); const p = Math.floor(n / m.size * 100); if (p !== this.progress) this.set('loading', { progress: p }); }
      } finally { await new Promise(ok => out.end(ok)); }
      if (!await this.valid(file + '.part', m)) { await rm(file + '.part', { force: true }); throw new Error('Die Prüfsumme des Updates stimmt nicht. Es wurde nichts installiert.'); }
      await rename(file + '.part', file);
    }
    this.file = file;
    this.set('ready', { next: m, progress: 100 });
  }
  async valid(f, m) { return (await stat(f).then(s => s.size, () => -1)) === m.size && await sha(f) === m.sha256; }
  /** Prüft die Datei direkt vor dem Start noch einmal. */
  async install(restart) {
    if (this.state !== 'ready') return false;
    if (!await this.valid(this.file, this.next)) { this.set('error', { error: 'Die Updatedatei wurde verändert und wird nicht gestartet.' }); return false; }
    this.run(this.file, ['/S', '--updated', ...(restart ? ['--force-run'] : [])]);
    return true;
  }
}
