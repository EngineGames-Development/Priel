// Passwortspeicher eines Profils. Die Datei ist immer mit dem Windows-Konto verschlüsselt (DPAPI über safeStorage),
// mit Hauptpasswort zusätzlich mit AES-256-GCM. Passwörter verlassen den Hauptprozess nur auf eine Handlung hin.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, randomUUID, scrypt } from 'node:crypto';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const KDF = { N: 1 << 17, r: 8, p: 1 };
const derive = (pw, salt) => promisify(scrypt)(pw.normalize('NFKC'), Buffer.from(salt, 'base64'), 32, { ...KDF, maxmem: 256 * 1024 * 1024 });
const IDLE = 15 * 60e3;
const strip = ({ id, origin, user, at, used }) => ({ id, origin, user, at, used });
export const originOf = u => { try { const o = new URL(u).origin; return /^https?:/.test(o) ? o : ''; } catch { return ''; } };

/** Zufälliges Passwort mit allen Zeichenarten, ohne leicht verwechselbare Zeichen. */
export function generate(n = 20) {
  const sets = ['abcdefghijkmnpqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_.!?+*#'], all = sets.join('');
  const c = [...sets.map(s => s[randomInt(s.length)]), ...Array.from({ length: n - 4 }, () => all[randomInt(all.length)])];
  for (let i = c.length - 1; i > 0; i--) { const j = randomInt(i + 1); [c[i], c[j]] = [c[j], c[i]]; }
  return c.join('');
}

export function parseCSV(text) {
  const rows = [[]];
  let cell = '', quoted = false;
  const s = text.replace(/^\ufeff/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  return rows.filter(r => r.some(Boolean));
}

export class Vault {
  data = null; // null: gesperrt oder noch nicht geladen
  key = null;
  salt = null;
  broken = '';
  queue = Promise.resolve();
  timer = null;

  constructor(file, safe) { this.file = file; this.safe = safe; this.ready = this.load(); }

  async load() {
    const raw = await readFile(this.file).catch(e => { if (e.code === 'ENOENT') return null; this.broken = e.message; return null; });
    if (!raw) { if (!this.broken) this.data = { items: [], never: [] }; return; }
    try {
      const o = JSON.parse(this.safe.decryptString(raw));
      if (o.salt) { this.salt = o.salt; this.sealed = o; } else this.data = o.data;
    } catch { this.broken = 'Die Passwortdatei lässt sich mit diesem Windows-Konto nicht öffnen. Priel lässt sie unverändert.'; }
  }
  get locked() { return !this.data && !this.broken; }
  status() { return { locked: this.locked, master: !!this.salt, broken: this.broken, count: this.data?.items.length ?? null }; }
  need() {
    if (this.broken) throw new Error(this.broken);
    if (!this.data) throw new Error('Entsperre zuerst den Passwortspeicher.');
    if (this.salt) { clearTimeout(this.timer); this.timer = setTimeout(() => this.lock(), IDLE); this.timer.unref?.(); }
    return this.data;
  }

  save() {
    if (!this.safe.isEncryptionAvailable()) throw new Error('Windows kann Passwörter gerade nicht verschlüsselt speichern.');
    let o = { v: 1, data: this.data };
    if (this.salt) {
      const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', this.key, iv);
      const body = Buffer.concat([c.update(JSON.stringify(this.data)), c.final()]);
      o = { v: 1, salt: this.salt, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), body: body.toString('base64') };
      this.sealed = o;
    }
    const bytes = this.safe.encryptString(JSON.stringify(o));
    // Nacheinander und erst vollständig schreiben: nie zwei Schreibvorgänge zugleich, nie eine halbe Datei.
    return this.queue = this.queue.catch(() => {}).then(async () => { await mkdir(path.dirname(this.file), { recursive: true }); await writeFile(this.file + '.tmp', bytes); await rename(this.file + '.tmp', this.file); });
  }

  async open(pw) {
    const s = this.sealed, key = await derive(pw, s.salt), d = createDecipheriv('aes-256-gcm', key, Buffer.from(s.iv, 'base64'));
    d.setAuthTag(Buffer.from(s.tag, 'base64'));
    try { return { key, data: JSON.parse(Buffer.concat([d.update(Buffer.from(s.body, 'base64')), d.final()])) }; } catch { throw new Error('Das Hauptpasswort ist falsch.'); }
  }
  async unlock(pw) {
    if (this.broken) throw new Error(this.broken);
    if (!this.salt) return;
    await this.queue.catch(() => {});
    const { key, data } = await this.open(pw);
    this.key = key; this.data = data; this.need();
  }
  lock() { if (!this.salt) return; clearTimeout(this.timer); this.data = null; this.key = null; this.onlock?.(); }
  async setMaster(now, next) {
    if (this.salt) { await this.queue.catch(() => {}); this.data = (await this.open(now)).data; }
    this.need();
    if (next && next.length < 10) throw new Error('Das Hauptpasswort braucht mindestens 10 Zeichen.');
    if (next) { const salt = randomBytes(16).toString('base64'), key = await derive(next, salt); this.salt = salt; this.key = key; } else { this.salt = this.key = this.sealed = null; clearTimeout(this.timer); }
    await this.save();
  }

  list() { return this.need().items.map(strip); }
  get(id) { const i = this.need().items.find(x => x.id === id); if (!i) throw new Error('Dieser Eintrag existiert nicht mehr.'); return i; }
  /** Nur exakt dieselbe Herkunft: login.example.com bekommt nie die Daten von example.com. */
  matches(origin) { return this.need().items.filter(i => i.origin === origin).sort((a, b) => (b.used || 0) - (a.used || 0)).map(strip); }
  /** Was wäre bei dieser Anmeldung zu tun? null, 'new' oder 'update' */
  plan(origin, user, pass) {
    const d = this.need();
    if (d.never.includes(origin)) return null;
    const same = d.items.find(i => i.origin === origin && i.user === user);
    if (same) return same.pass === pass ? null : 'update';
    if (!user && d.items.some(i => i.origin === origin && i.pass === pass)) return null;
    return 'new';
  }
  async put({ origin, user = '', pass }) {
    const d = this.need();
    if (!originOf(origin)) throw new Error('Gib eine Adresse ein, die mit https:// beginnt.');
    if (!pass) throw new Error('Gib ein Passwort ein.');
    const i = d.items.find(x => x.origin === origin && x.user === user);
    if (i) { i.pass = pass; i.at = Date.now(); } else d.items.push({ id: randomUUID(), origin, user, pass, at: Date.now(), used: 0 });
    await this.save();
  }
  async edit(id, { user, pass }) { const i = this.get(id); i.user = user; if (pass) i.pass = pass; i.at = Date.now(); await this.save(); }
  async remove(id) { const d = this.need(); d.items = d.items.filter(i => i.id !== id); await this.save(); }
  async never(origin) { const d = this.need(); if (!d.never.includes(origin)) { d.never.push(origin); await this.save(); } }
  async used(id) { this.get(id).used = Date.now(); await this.save(); }

  async importCSV(text) {
    const [head, ...rows] = parseCSV(text), d = this.need(), h = (head || []).map(x => x.trim().toLowerCase());
    const at = (...n) => h.findIndex(x => n.includes(x)), u = at('url', 'login_uri', 'website'), n = at('username', 'login_username', 'user'), p = at('password', 'login_password');
    if (u < 0 || p < 0) throw new Error('Die Datei braucht die Spalten url, username und password.');
    let added = 0, skipped = 0;
    for (const r of rows) {
      const origin = originOf(r[u]), user = r[n] || '', pass = r[p];
      if (!origin || !pass || d.items.some(i => i.origin === origin && i.user === user)) { skipped++; continue; }
      d.items.push({ id: randomUUID(), origin, user, pass, at: Date.now(), used: 0 }); added++;
    }
    await this.save();
    return { added, skipped };
  }
  exportCSV() { const q = s => '"' + String(s).replace(/"/g, '""') + '"'; return 'name,url,username,password\r\n' + this.need().items.map(i => [new URL(i.origin).hostname, i.origin, i.user, i.pass].map(q).join(',')).join('\r\n') + '\r\n'; }

  /** Sucht Passwörter in bekannten Datenlecks. Es werden nur die ersten 5 Zeichen des SHA-1-Werts übertragen. */
  async leaks(fetchText) {
    const by = new Map();
    for (const i of this.need().items) { const h = createHash('sha1').update(i.pass).digest('hex').toUpperCase(); (by.get(h) || by.set(h, []).get(h)).push(i.id); }
    const bad = {}, todo = [...by.keys()], reused = [...by.values()].filter(v => v.length > 1).flat();
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let h; (h = todo.pop());) for (const l of (await fetchText('https://api.pwnedpasswords.com/range/' + h.slice(0, 5))).split(/\r?\n/)) { const [tail, n] = l.split(':'); if (tail === h.slice(5) && +n > 0) for (const id of by.get(h)) bad[id] = +n; }
    }));
    return { bad, reused };
  }
}
