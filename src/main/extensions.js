// Chrome-Erweiterungen: Prüfen, Entpacken, Laden. Quelle ist immer eine Datei oder ein Ordner, den der Nutzer auswählt.
import { readFile, writeFile, mkdir, rm, cp, readdir, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { ElectronChromeExtensions } from 'electron-chrome-extensions';

const MAX = 200 * 1024 * 1024;

/** .crx ist ein ZIP mit signiertem Vorspann. */
function stripCrx(b) {
  if (b.subarray(0, 4).toString('latin1') !== 'Cr24') return b;
  const v = b.readUInt32LE(4);
  if (v === 3) return b.subarray(12 + b.readUInt32LE(8));
  if (v === 2) return b.subarray(16 + b.readUInt32LE(8) + b.readUInt32LE(12));
  throw new Error('Unbekannte Version der .crx-Datei.');
}

const inside = (dir, f) => { const p = path.resolve(dir, f); return p.startsWith(path.resolve(dir) + path.sep) ? p : null; };

async function describe(dir) {
  let m;
  try { m = JSON.parse((await readFile(path.join(dir, 'manifest.json'), 'utf8')).replace(/^\uFEFF/, '')); } catch { throw new Error('Hier fehlt eine gültige manifest.json. Das ist keine Erweiterung.'); }
  if (![2, 3].includes(m.manifest_version)) throw new Error('Diese Manifest-Version wird nicht unterstützt.');
  let msg = {};
  if (m.default_locale) for (const l of ['de', m.default_locale]) try { msg = JSON.parse((await readFile(path.join(dir, '_locales', path.basename(l), 'messages.json'), 'utf8')).replace(/^\uFEFF/, '')); break; } catch { /* nächste Sprache */ }
  const low = Object.fromEntries(Object.entries(msg).map(([k, v]) => [k.toLowerCase(), v.message]));
  const tr = s => String(s || '').replace(/__MSG_(\w+)__/g, (_, k) => low[k.toLowerCase()] ?? k);
  const icons = Object.entries(m.icons || {}).sort((a, b) => b[0] - a[0]);
  const file = icons.length && inside(dir, String((icons.find(i => +i[0] <= 64) || icons.at(-1))[1]).replace(/^\/+/, ''));
  const png = file && await readFile(file).catch(() => null);
  return {
    name: tr(m.name).slice(0, 80), version: String(m.version || ''), about: tr(m.description).slice(0, 300), options: !!(m.options_page || m.options_ui?.page),
    icon: png ? `data:image/${/\.svg$/i.test(file) ? 'svg+xml' : 'png'};base64,${png.toString('base64')}` : null,
    permissions: [...new Set([...(m.permissions || []), ...(m.host_permissions || []), ...(m.content_scripts || []).flatMap(c => c.matches || [])].filter(p => typeof p === 'string'))],
  };
}

export class Extensions {
  loaded = new Map();
  pending = new Map();

  constructor(ses, dir, impl) {
    this.ses = ses; this.dir = dir;
    this.api = new ElectronChromeExtensions({ session: ses, ...impl });
  }

  async loadAll() {
    await rm(path.join(this.dir, '.neu'), { recursive: true, force: true }).catch(() => {});
    for (const e of await readdir(this.dir, { withFileTypes: true }).catch(() => [])) if (e.isDirectory() && !e.name.startsWith('.')) await this.load(e.name).catch(x => console.warn('Erweiterung nicht geladen:', e.name, x.message));
  }

  async load(key) {
    const dir = path.join(this.dir, key), info = await describe(dir);
    const off = await stat(path.join(this.dir, key + '.aus')).then(() => true, () => false);
    const id = off ? null : (await this.ses.extensions.loadExtension(dir)).id;
    this.loaded.set(key, { key, id, on: !off, ...info });
  }

  /** Schritt 1: auspacken und beschreiben. Geladen wird erst nach Zustimmung. */
  async inspect(source) {
    const token = randomUUID(), dir = path.join(this.dir, '.neu', token);
    await mkdir(dir, { recursive: true });
    try {
      if ((await stat(source)).isDirectory()) await cp(source, dir, { recursive: true });
      else {
        const b = await readFile(source);
        if (b.length > MAX) throw new Error('Die Datei ist zu groß.');
        let size = 0, files;
        try { files = unzipSync(stripCrx(b), { filter: f => { size += f.originalSize; if (size > MAX) throw new Error('zu groß'); return true; } }); } catch { throw new Error('Die Datei lässt sich nicht entpacken.'); }
        for (const [n, data] of Object.entries(files)) {
          const p = inside(dir, n);
          if (!p) throw new Error('Die Datei enthält unerlaubte Pfade.');
          if (n.endsWith('/')) continue;
          await mkdir(path.dirname(p), { recursive: true });
          await writeFile(p, data);
        }
      }
      const info = await describe(dir);
      this.pending.set(token, dir);
      return { token, ...info };
    } catch (e) { await rm(dir, { recursive: true, force: true }); throw e; }
  }

  async install(token) {
    const from = this.pending.get(token);
    if (!from) throw new Error('Die Auswahl ist abgelaufen.');
    this.pending.delete(token);
    const key = randomUUID().slice(0, 8);
    await cp(from, path.join(this.dir, key), { recursive: true });
    await rm(from, { recursive: true, force: true });
    try { await this.load(key); } catch (e) { await rm(path.join(this.dir, key), { recursive: true, force: true }); throw new Error('Die Erweiterung lässt sich nicht laden: ' + e.message); }
  }

  async discard(token) { const d = this.pending.get(token); this.pending.delete(token); if (d) await rm(d, { recursive: true, force: true }); }

  async toggle(key, on) {
    const e = this.loaded.get(key);
    if (!e) return;
    if (e.id) this.ses.extensions.removeExtension(e.id);
    const mark = path.join(this.dir, key + '.aus');
    if (on) await rm(mark, { force: true }); else await writeFile(mark, '');
    await this.load(key);
  }

  async remove(key) {
    const e = this.loaded.get(key);
    if (!e) return;
    if (e.id) this.ses.extensions.removeExtension(e.id);
    this.loaded.delete(key);
    await rm(path.join(this.dir, key), { recursive: true, force: true });
    await rm(path.join(this.dir, key + '.aus'), { force: true });
  }

  list() {
    const actions = new Map(this.api.api.browserAction.getState().actions.map(a => [a.id, a]));
    return [...this.loaded.values()].map(e => ({ ...e, action: actions.has(e.id), badge: actions.get(e.id)?.text || '' }));
  }

  click(id, tabId, rect) { this.api.api.browserAction.activateClick({ eventType: 'click', extensionId: id, tabId, anchorRect: rect, alignment: 'bottom left' }); }
}
