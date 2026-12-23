// Einstellungsseite (priel://settings/)
import { $, el, icon, ask } from './lib.js';
import { store, info, applySettings, save, flush, clearSiteData, SEARCH } from './store.js';

const SECTIONS = [['general', 'Allgemein'], ['privacy', 'Schutz'], ['pw', 'Passwörter'], ['perms', 'Berechtigungen'], ['vpn', 'VPN'], ['tor', 'Tor'], ['profiles', 'Profile'], ['ext', 'Erweiterungen'], ['data', 'Daten löschen'], ['about', 'Über und Rechtliches']];
const PERMS = { audio: 'Mikrofon', video: 'Kamera', 'audio+video': 'Kamera und Mikrofon', geolocation: 'Standort', notifications: 'Benachrichtigungen', 'clipboard-read': 'Zwischenablage lesen' };
export const permName = k => PERMS[k] || k;
let current = 'general', hooks = {};

const row = (title, text, control) => el('div.set', {}, el('div', {}, el('b', {}, title), text ? el('p', {}, text) : null), control);
const sw = (label, on, set) => el('button.switch', { role: 'switch', 'aria-checked': String(!!on), 'aria-label': label, onclick: e => { const b = e.currentTarget, v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(v)); set(v); } });
const toggle = (title, text, obj, key) => row(title, text, sw(title, obj[key], v => { obj[key] = v; applySettings(); }));
const pick = (label, value, options, set) => { const s = el('select', { 'aria-label': label, onchange: e => set(e.target.value) }, options.map(([v, t]) => el('option', { value: v }, t))); s.value = value; return s; };
const btn = (text, run, cls = '') => el('button.btn' + cls, { onclick: run }, text);
const note = (...k) => el('p.note', {}, ...k);
const link = (text, url) => el('button.link', { onclick: () => hooks.open(url) }, text);
const fail = async r => { if (r?.error) await ask({ title: 'Das hat nicht geklappt', text: r.error, ok: 'OK', cancel: null }); return !r?.error; };

let found = null; // Ergebnis der letzten Passwortprüfung
export async function unlock() {
  const v = await ask({ title: 'Passwortspeicher entsperren', fields: [{ name: 'p', label: 'Hauptpasswort', type: 'password' }], ok: 'Entsperren' });
  return v ? fail(await native.pwUnlock(v.p)) : false;
}

const VIEWS = {
  general: () => [
    row('Suchmaschine', 'Gilt für Adresszeile und Startseite.', pick('Suchmaschine', store.settings.search, Object.entries(SEARCH).map(([k, v]) => [k, v[0]]), v => { store.settings.search = v; applySettings(); })),
    toggle('Tabs vom letzten Mal öffnen', 'Beim Start erscheinen die zuletzt offenen Tabs wieder.', store.settings, 'restore'),
    toggle('Bei Downloads nach dem Speicherort fragen', 'Sonst landen Dateien im Ordner „Downloads“.', store.settings, 'askDownload'),
    row('Lesezeichen', 'Übernimm Lesezeichen aus einem anderen Browser. Exportiere sie dort als HTML-Datei.', el('div.btns', {}, btn('Importieren', importMarks), btn('Exportieren', exportMarks))),
    toggle('Eigene Priel-Engine anbieten', 'Experimentell. Zeigt bei Websites einen Umschalter zur selbst geschriebenen Engine. Werbeblocker und Erweiterungen wirken dort nicht.', store.settings, 'labs'),
  ],
  privacy: () => {
    const s = store.settings.shields;
    return [
      toggle('Werbung blockieren', 'Blockiert Werbung und blendet leere Werbeflächen aus.', s, 'ads'),
      toggle('Tracker blockieren', 'Blockiert Dienste, die dich über Websites hinweg verfolgen.', s, 'trackers'),
      toggle('Vor Schadseiten warnen', 'Vergleicht Adressen auf deinem Gerät mit Listen bekannter Schad- und Betrugsseiten (Phishing). Ganz neue Betrugsseiten können fehlen.', s, 'malware'),
      toggle('HTTPS zuerst', 'Öffnet Websites verschlüsselt und fragt, bevor eine Seite ohne Verschlüsselung geladen wird.', s, 'https'),
      toggle('Cookies von Drittanbietern blockieren', 'Eingebettete Dienste erhalten keine Cookies. Schalte den Schutz für eine Website ab, falls die Anmeldung dort scheitert.', s, 'cookies'),
      toggle('Wiedererkennung erschweren', 'Verändert Messwerte von Grafik, Ton und Hardware leicht, damit Tracker dein Gerät nicht wiedererkennen. Wirkt nach dem Neuladen.', s, 'finger'),
      toggle('Weitergabe meiner Daten widersprechen', 'Sendet das Signal „Global Privacy Control“ an jede Website.', s, 'gpc'),
      row('Verschlüsseltes DNS', 'Verbirgt aufgerufene Adressen vor deinem Internetanbieter. Der gewählte Dienst sieht sie stattdessen.', pick('Verschlüsseltes DNS', store.settings.dns, [['auto', 'Automatisch'], ['quad9', 'Quad9'], ['mullvad', 'Mullvad'], ['cloudflare', 'Cloudflare'], ['off', 'Aus']], v => { store.settings.dns = v; applySettings(); })),
      row('Filterlisten', 'Werden im Hintergrund aktualisiert.', btn('Jetzt aktualisieren', async e => { const b = e.currentTarget; b.disabled = true; b.textContent = 'Wird aktualisiert'; const ok = await native.shieldsUpdate(); b.textContent = ok ? 'Aktuell' : 'Nicht erreichbar'; b.disabled = false; })),
      note('Einige Websites untersagen Werbeblocker in ihren Nutzungsbedingungen. Den Schutz schaltest du pro Website über das Schildsymbol ab.'),
    ];
  },
  pw: async () => {
    if (info.kind === 'tor') return [note('Tor-Fenster haben keinen Zugriff auf Passwörter.')];
    const s = await native.pwStatus();
    if (s.broken) return [note(s.broken)];
    const master = async () => {
      const v = await ask({ title: s.master ? 'Hauptpasswort ändern' : 'Hauptpasswort festlegen', text: s.master ? 'Lass das neue Feld leer, um das Hauptpasswort zu entfernen.' : 'Priel fragt danach, bevor es Passwörter zeigt oder einfügt. Vergisst du es, sind die gespeicherten Passwörter verloren.', fields: [...(s.master ? [{ name: 'now', label: 'Bisheriges Hauptpasswort', type: 'password' }] : []), { name: 'a', label: 'Neues Hauptpasswort', type: 'password' }, { name: 'b', label: 'Neues Hauptpasswort wiederholen', type: 'password' }], check: x => (x.a !== x.b ? 'Die neuen Passwörter stimmen nicht überein.' : !x.a && !s.master ? 'Gib ein Hauptpasswort ein.' : x.a && x.a.length < 10 ? 'Nimm mindestens 10 Zeichen.' : '') });
      if (v) { await fail(await native.pwMaster(v.now, v.a)); draw(); }
    };
    if (s.locked) return [row('Der Passwortspeicher ist gesperrt', 'Gib dein Hauptpasswort ein, um fortzufahren.', btn('Entsperren', async () => { await unlock(); draw(); }, '.main'))];
    const { items } = await native.pwList();
    if (!items) return [note('Der Passwortspeicher ist gesperrt.')];
    const host = o => o.replace(/^https?:\/\/(www\.)?/, ''), box = el('div.rows');
    const edit = async i => {
      const v = await ask({ title: i ? host(i.origin) : 'Passwort hinzufügen', fields: [...(i ? [] : [{ name: 'url', label: 'Website' }]), { name: 'user', label: 'Benutzername', value: i?.user }, { name: 'pass', label: i ? 'Neues Passwort (leer: unverändert)' : 'Passwort', type: 'password' }], check: x => (!i && !x.url ? 'Gib eine Website ein.' : !i && !x.pass ? 'Gib ein Passwort ein.' : '') });
      if (v) { await fail(i ? await native.pwEdit(i.id, v) : await native.pwPut(v)); draw(); }
    };
    const fill = q => box.replaceChildren(...items.filter(i => (i.origin + ' ' + i.user).toLowerCase().includes(q.toLowerCase())).sort((a, b) => host(a.origin).localeCompare(host(b.origin))).map(i => {
      const sub = el('p', {}, i.user || 'Ohne Benutzername'), warn = found?.bad[i.id] ? 'Dieses Passwort steht in bekannten Datenlecks. Ändere es.' : found?.reused.includes(i.id) ? 'Du nutzt dieses Passwort mehrfach.' : '';
      let shown = false;
      return el('div.set', {}, el('div', {}, el('b', {}, host(i.origin)), sub, warn ? el('p.bad', {}, warn) : null), el('div.btns', {},
        btn('Anzeigen', async e => { const b = e.currentTarget; if (shown) { shown = false; sub.textContent = i.user || 'Ohne Benutzername'; b.textContent = 'Anzeigen'; return; } const r = await native.pwReveal(i.id); if (await fail(r)) { shown = true; sub.replaceChildren((i.user ? i.user + '  ' : ''), el('code', {}, r.pass)); b.textContent = 'Verbergen'; } }),
        btn('Kopieren', async e => { const b = e.currentTarget; if (await fail(await native.pwCopy(i.id))) { b.textContent = 'Kopiert'; setTimeout(() => { b.textContent = 'Kopieren'; }, 1500); } }),
        btn('Bearbeiten', () => edit(i)),
        btn('Löschen', async () => { if (await ask({ title: 'Passwort löschen?', text: `${host(i.origin)}\n${i.user}`, ok: 'Löschen' })) { await fail(await native.pwRemove(i.id)); draw(); } })));
    }));
    fill('');
    return [
      row('Gespeicherte Passwörter', items.length ? `${items.length === 1 ? 'Ein Eintrag' : items.length + ' Einträge'}. Priel fügt sie nur ein, wenn du auf das Feld klickst, und nur auf der passenden Website.` : 'Priel bietet nach einer Anmeldung an, das Passwort zu speichern.', el('div.btns', {}, btn('Hinzufügen', () => edit(), '.main'), btn('Importieren', async () => { const r = await native.pwImport(); if (await fail(r) && r.added !== undefined) { await ask({ title: 'Import abgeschlossen', text: `${r.added} Passwörter hinzugefügt, ${r.skipped} übersprungen. Lösche jetzt die CSV-Datei, denn sie ist unverschlüsselt.`, ok: 'OK', cancel: null }); draw(); } }), btn('Exportieren', async () => { if (items.length && await ask({ title: 'Passwörter exportieren?', text: 'Die Datei ist unverschlüsselt. Jeder, der sie öffnet, kann alle Passwörter lesen.', ok: 'Exportieren' })) await fail(await native.pwExport()); }))),
      row('Hauptpasswort', s.master ? 'Aktiv. Priel sperrt den Speicher nach 15 Minuten.' : 'Ohne Hauptpasswort kann jeder, der dein Windows-Konto benutzt, die Passwörter sehen.', el('div.btns', {}, s.master ? btn('Jetzt sperren', async () => { await native.pwLock(); draw(); }) : null, btn(s.master ? 'Ändern' : 'Festlegen', master))),
      items.length ? row('Passwörter prüfen', 'Fragt den Dienst Have I Been Pwned, ob ein Passwort in Datenlecks steht. Übertragen werden nur die ersten 5 Zeichen einer Prüfsumme, nie das Passwort.', btn('Prüfen', async e => { const b = e.currentTarget; b.disabled = true; b.textContent = 'Wird geprüft'; const r = await native.pwLeaks(); b.disabled = false; b.textContent = 'Prüfen'; if (await fail(r)) { found = r; const n = Object.keys(r.bad).length; await ask({ title: 'Prüfung abgeschlossen', text: n || r.reused.length ? `${n} in Datenlecks gefunden, ${r.reused.length} mehrfach verwendet.` : 'Kein Passwort wurde in Datenlecks gefunden oder mehrfach verwendet.', ok: 'OK', cancel: null }); draw(); } })) : null,
      items.length > 5 ? el('input.search', { placeholder: 'Passwörter durchsuchen', 'aria-label': 'Passwörter durchsuchen', oninput: e => fill(e.target.value) }) : null, box];
  },
  perms: () => {
    const list = Object.entries(store.settings.perms).flatMap(([h, p]) => Object.entries(p).map(([k, v]) => [h, k, v]));
    return [note('Websites müssen fragen, bevor sie Kamera, Mikrofon, Standort, Benachrichtigungen oder die Zwischenablage nutzen. Alles andere ist gesperrt.'),
      ...list.map(([h, k, v]) => row(h, permName(k), el('div.btns', {}, pick(permName(k), v ? '1' : '0', [['1', 'Erlaubt'], ['0', 'Blockiert']], x => { store.settings.perms[h][k] = x === '1'; applySettings(); }), btn('Zurücksetzen', () => { delete store.settings.perms[h][k]; if (!Object.keys(store.settings.perms[h]).length) delete store.settings.perms[h]; applySettings(); draw(); })))),
      list.length ? null : note('Noch keine Website hat eine Berechtigung angefragt.')];
  },
  vpn: async () => {
    const v = await native.vpn();
    const text = { off: 'Aus', connecting: 'Verbindung wird aufgebaut', on: 'Verbunden', error: 'Fehler' }[v.state];
    return [
      row(v.on ? text : 'VPN ist aus', v.on && v.error ? v.error : v.server ? 'Server: ' + v.server : 'Es ist noch kein Zugang eingerichtet.', v.server ? sw('VPN', v.on, async on => { await fail(on ? await native.vpnOn() : await native.vpnOff()); draw(); }) : null),
      row('Zugang', 'Lade bei deinem VPN-Anbieter eine WireGuard-Datei (.conf) herunter und wähle sie hier aus. Der Schlüssel wird verschlüsselt gespeichert.', el('div.btns', {}, btn(v.server ? 'Andere Datei wählen' : 'WireGuard-Datei wählen', async () => { await fail(await native.vpnImport()); draw(); }, v.server ? '' : '.main'), v.server ? btn('Entfernen', async () => { if (await ask({ title: 'VPN-Zugang entfernen?', text: 'Die gespeicherte Datei wird gelöscht. Beim Anbieter ändert sich nichts.', ok: 'Entfernen' })) { await native.vpnRemove(); draw(); } }) : null)),
      note('Das VPN gilt für alle Priel-Fenster außer Tor, nicht für andere Programme. Bricht es ab, blockiert Priel den Datenverkehr, bis die Verbindung wieder steht.'),
      note('Priel betreibt keine eigenen VPN-Server. Du brauchst einen Anbieter, der WireGuard-Dateien ausgibt, oder einen eigenen Server. Für den Zugang gelten die Bedingungen des Anbieters.'),
    ];
  },
  tor: async () => {
    const t = await native.tor();
    return [
      row('Tor-Fenster', t.state === 'on' ? 'Tor ist verbunden.' : t.state === 'connecting' ? t.error || `Verbindung wird aufgebaut: ${t.progress} %` : 'Leitet alles über das Tor-Netzwerk und öffnet auch .onion-Adressen.', btn('Tor-Fenster öffnen', () => native.windowTor(), '.main')),
      row('Brücke verwenden', 'Brücken helfen, wenn ein Virenscanner oder ein Netzwerk Tor stört. „Automatisch“ wechselt erst dann auf eine Brücke.' + (t.bridge ? ' Zurzeit aktiv.' : ''), pick('Brücke verwenden', t.mode, [['auto', 'Automatisch'], ['on', 'Immer'], ['off', 'Nie']], async v => { await native.torMode(v); draw(); })),
      note('Tor verbirgt deine IP-Adresse vor Websites. Ein Tor-Fenster in Priel schützt aber nicht so gut vor Wiedererkennung wie der Tor Browser. Wenn deine Sicherheit davon abhängt, nutze den ', link('Tor Browser', 'https://www.torproject.org/download/'), '.'),
      note('Melde dich in Tor-Fenstern nicht mit Konten an, die deinen Namen kennen. In einigen Ländern ist Tor eingeschränkt oder verboten.'),
      note('Priel ist unabhängig vom Tor Project und wird von ihm weder geprüft noch unterstützt.'),
    ];
  },
  profiles: async () => {
    const list = await native.profiles();
    return [note('Jedes Profil hat eigene Cookies, Anmeldungen, Lesezeichen, Erweiterungen und einen eigenen Verlauf. So bleibst du bei derselben Website mit mehreren Konten angemeldet.'),
      ...list.map(p => row(p.name, p.current ? 'Dieses Fenster' : p.open ? 'Geöffnet' : '', el('div.btns', {}, p.current ? null : btn('Öffnen', () => native.profileOpen(p.id)), btn('Umbenennen', async () => { const v = await ask({ title: 'Profil umbenennen', fields: [{ name: 'n', label: 'Name', value: p.name }], check: x => !x.n && 'Gib einen Namen ein.' }); if (v) { await native.profileRename(p.id, v.n); draw(); } }),
        p.id === 'main' || p.current ? null : btn('Löschen', async () => { if (await ask({ title: `Profil „${p.name}“ löschen?`, text: 'Lesezeichen, Verlauf, Anmeldungen und Erweiterungen dieses Profils werden dauerhaft gelöscht.', ok: 'Profil löschen' })) { await fail(await native.profileRemove(p.id)); draw(); } })))),
      btn('Profil hinzufügen', async () => { const v = await ask({ title: 'Profil hinzufügen', fields: [{ name: 'n', label: 'Name' }], ok: 'Hinzufügen', check: x => !x.n && 'Gib einen Namen ein.' }); if (v) { await native.profileAdd(v.n); draw(); } }, '.main'),
      note('Profile liegen nur auf diesem Computer. Wer dein Windows-Konto benutzt, kann sie öffnen.')];
  },
  ext: async () => {
    if (info.kind !== 'normal') return [note('Erweiterungen laufen nur in normalen Fenstern.')];
    const list = await native.extList();
    const add = folder => async () => {
      const x = await native.extPick(folder);
      if (!await fail(x) || !x?.token) return;
      const all = x.permissions.some(p => p === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(p));
      const ok = await ask({ title: `„${x.name}“ hinzufügen?`, text: `${all ? 'Kann alle Daten auf allen Websites lesen und ändern.\n\n' : ''}Berechtigungen: ${x.permissions.join(', ') || 'keine'}`, ok: 'Hinzufügen' });
      if (ok) await fail(await native.extInstall(x.token)); else await native.extDiscard(x.token);
      draw();
    };
    return [row('Erweiterung hinzufügen', 'Wähle eine .crx- oder .zip-Datei oder einen entpackten Ordner vom Hersteller. Füge nur hinzu, was du kennst.', el('div.btns', {}, btn('Datei wählen', add(false), '.main'), btn('Ordner wählen', add(true)))),
      ...list.map(e => { const r = row(`${e.name} ${e.version}`, e.about, el('div.btns', {}, btn('Entfernen', async () => { if (await ask({ title: `„${e.name}“ entfernen?`, text: 'Die Erweiterung und ihre Daten werden gelöscht.', ok: 'Entfernen' })) { await native.extRemove(e.key); draw(); } }), sw(e.name, e.on, async on => { await fail(await native.extToggle(e.key, on)); draw(); }))); if (e.icon) r.prepend(el('img', { src: e.icon, alt: '' })); return r; }),
      note('Viele Chrome-Erweiterungen laufen, aber nicht alle. Den Chrome Web Store kann Priel nicht direkt nutzen. Viele Hersteller bieten ihre Erweiterung als Datei an, zum Beispiel auf GitHub.')];
  },
  data: () => {
    const v = { history: true, cookies: false, cache: true, downloads: false };
    return [['history', 'Verlauf', 'Besuchte Seiten und ihre Symbole.'], ['cookies', 'Cookies und Websitedaten', 'Du wirst bei allen Websites abgemeldet.'], ['cache', 'Zwischenspeicher', 'Gespeicherte Bilder und Dateien.'], ['downloads', 'Downloadliste', 'Die Dateien selbst bleiben erhalten.']].map(([k, a, b]) => row(a, b, sw(a, v[k], x => { v[k] = x; })))
      .concat(btn('Ausgewählte Daten löschen', async e => { const b = e.currentTarget; b.disabled = true; if (v.history) { store.history = []; store.icons = {}; } if (v.cookies) clearSiteData(); await native.clearData(v); await flush(); b.textContent = 'Gelöscht'; hooks.changed(); }, '.main'), note('Lesezeichen und Einstellungen bleiben erhalten.'));
  },
  about: async () => {
    const u = await native.update();
    const said = { unset: 'Für diese Fassung ist noch keine Updatequelle eingerichtet. Sie aktualisiert sich nicht von selbst.', idle: u.checked ? 'Priel ist aktuell.' : 'Priel sucht regelmäßig nach Updates.', checking: 'Suche nach Updates', loading: `Version ${u.version} wird geladen: ${u.progress} %`, ready: `Version ${u.version} ist bereit und wird beim Beenden installiert.`, error: u.error }[u.state];
    const show = (title, file) => btn(title, async () => { const t = await native.legal(file); box.replaceChildren(el('pre', { tabIndex: 0 }, t || 'Datei nicht gefunden.')); box.scrollIntoView({ block: 'start' }); });
    const box = el('div');
    return [row('Priel ' + info.version, `Chromium ${info.chromium}, Electron ${info.electron}`), row('Updates', said, u.state === 'unset' ? null : u.state === 'ready' ? btn('Neu starten', () => native.updateInstall(), '.main') : btn('Jetzt suchen', async () => { await native.updateCheck(); draw(); })),
      u.state === 'unset' ? null : row('Updates automatisch installieren', 'Neue Versionen schließen Sicherheitslücken in Chromium.', sw('Updates automatisch installieren', u.auto, v => native.updateAuto(v))),
      row('Rechtliches', 'Datenschutzhinweise und die Lizenzen aller mitgelieferten Bestandteile.', el('div.btns', {}, show('Datenschutz', 'DATENSCHUTZ.md'), show('Lizenzen', 'THIRD-PARTY-NOTICES.txt'))),
      note('Priel ist ein unabhängiges Projekt. Namen und Marken wie Chromium, Tor, WireGuard und die der Suchmaschinen gehören ihren Inhabern.'), box];
  },
};

function importMarks() {
  native.bookmarksImport().then(async html => {
    if (!html) return;
    const have = new Set(store.bookmarks.map(b => b.url)), add = [];
    for (const a of new DOMParser().parseFromString(html, 'text/html').querySelectorAll('a[href]')) if (/^https?:/.test(a.href) && !have.has(a.href)) { have.add(a.href); add.push({ url: a.href, title: a.textContent.trim().slice(0, 200) || a.href, pinned: false }); }
    store.bookmarks.push(...add); save(); hooks.changed();
    ask({ title: 'Lesezeichen importiert', text: add.length ? `${add.length} Lesezeichen wurden hinzugefügt.` : 'Die Datei enthält keine neuen Lesezeichen.', ok: 'OK', cancel: null });
  });
}
function exportMarks() {
  const e = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  native.bookmarksExport(`<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">\n<TITLE>Bookmarks</TITLE>\n<H1>Bookmarks</H1>\n<DL><p>\n${store.bookmarks.map(b => `<DT><A HREF="${e(b.url)}">${e(b.title)}</A>`).join('\n')}\n</DL><p>\n`);
}

export async function draw(section) {
  if (section) current = section;
  const at = current, kids = await VIEWS[at]();
  if (at !== current) return;
  $('#settings').replaceChildren(
    el('nav', { 'aria-label': 'Einstellungen' }, el('h1', {}, 'Einstellungen'), SECTIONS.map(([k, n]) => el('button', { 'aria-current': k === current ? 'page' : null, onclick: () => { draw(k); hooks.section(k); } }, n))),
    el('div.body', {}, el('h2', {}, SECTIONS.find(s => s[0] === current)[1]), kids.flat().filter(Boolean)));
}
export const redrawIf = (...s) => { if (!$('#settings').hidden && s.includes(current)) draw(); };
export function initSettings(h) { hooks = h; }
