// Beschreibt und signiert dist/Priel-Setup.exe. Danach die drei Dateien in dist/ an der Updatequelle veröffentlichen.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import source from '../src/main/update-source.js';
const dist = path.resolve(import.meta.dirname, '../dist'), exe = readFileSync(path.join(dist, 'Priel-Setup.exe'));
const { version } = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'));
const key = createPrivateKey(process.env.PRIEL_UPDATE_KEY || readFileSync(path.join(homedir(), '.priel', 'update-key.pem')));
if (createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64') !== source.key) throw new Error('Dieser Schlüssel passt nicht zum eingebauten öffentlichen Schlüssel.');
const text = Buffer.from(JSON.stringify({ version, file: 'Priel-Setup.exe', size: exe.length, sha256: createHash('sha256').update(exe).digest('hex'), date: new Date().toISOString() }));
writeFileSync(path.join(dist, 'latest.json'), text);
writeFileSync(path.join(dist, 'latest.json.sig'), sign(null, text, key).toString('base64'));
copyFileSync(path.resolve(dist, '../vendor/filters/phishing.bin'), path.join(dist, 'phishing.bin'));
const web = 'https://github.com/EngineGames-Development/priel/blob/main/', electron = JSON.parse(readFileSync(path.resolve(dist, '../node_modules/electron/package.json'), 'utf8')).version;
writeFileSync(path.join(dist, 'notes.md'), `Aktualisierte Fassung mit Electron ${electron}. Installiertes Priel ab 1.1.1 aktualisiert sich von selbst.

## Vor dem Installieren

- Der Installer hat **keine Windows-Codesignatur**. Windows zeigt „Unbekannter Herausgeber“, und Virenscanner prüfen ihn möglicherweise mehrere Minuten.
- Priel wurde **nicht unabhängig auf Sicherheit geprüft**. Du nutzt es auf eigenes Risiko.
- SHA-256 von \`Priel-Setup.exe\`: \`${createHash('sha256').update(exe).digest('hex')}\`

[Sicherheit](${web}SECURITY.md) · [Datenschutz](${web}legal/DATENSCHUTZ.md) · [Lizenzen](${web}legal/THIRD-PARTY-NOTICES.txt)

Enthält Tor und Lyrebird unverändert aus dem Tor Expert Bundle. Tor steht in dieser Fassung unter der GPL-3.0, Quelltext: https://gitlab.torproject.org/tpo/core/tor. Priel ist mit dem Tor Project nicht verbunden.

Die übrigen Dateien braucht die Updatefunktion.
`);
console.log('signiert:', version);
