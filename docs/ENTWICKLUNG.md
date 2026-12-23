# Priel entwickeln

Zurück zur [Übersicht](../README.md)

## Selbst bauen

```
npm install
npm run vendor      # lädt Tor, wireproxy und Filterlisten von den offiziellen Quellen, mit Prüfsumme
npm start
npm run dist        # baut dist/Priel-Setup.exe (Projektpfad unter etwa 150 Zeichen)
```

Bilder der README: `npm run shots`, das Tor-Bild mit `npm run shots -- --tor` (braucht Internet).

Tests: `npm test` (Engine), `npm run test:core`, `test:iso`, `test:vpn`, `test:pw`, `test:engine` in der echten App, `test:tor` mit Internet.

## Aufbau

| Aufgabe | Datei |
|---|---|
| Fenster, Profile, Sitzungen, Berechtigungen, Downloads | `src/main/main.js` |
| Blocker, Schadseitenliste, HTTPS zuerst, Cookies | `src/main/shields.js` |
| Tor und VPN | `src/main/tunnel.js` |
| Passwörter | `src/main/vault.js` |
| Updates | `src/main/updater.js` |
| Chrome-Erweiterungen | `src/main/extensions.js` |
| Oberfläche, Einstellungen | `src/ui/` |
| Eigene Engine | `src/engine/` |

## Sicherheit

- Websites laufen in der Chromium-Sandbox ohne Zugriff auf Node oder die Oberfläche. Jedes Fenster darf nur seine eigene Sitzung benutzen.
- Tor- und VPN-Verbindungen brechen geschlossen ab: Läuft der Tunnel nicht, wird nichts gesendet.
- Kamera, Mikrofon, Standort, Benachrichtigungen und Zwischenablage nur nach Rückfrage; USB, HID und Ähnliches nie.
- Passwörter: `src/main/vault.js`. Verschlüsselt mit dem Windows-Konto, auf Wunsch zusätzlich mit Hauptpasswort (scrypt, AES-256-GCM). Eingefügt wird nur auf Klick und nur bei exakt gleicher Herkunft.
- Schutz vor Wiedererkennung und Passwortfelder: `src/main/page.cjs`. Messwerte in Web Workern werden nicht verändert.
- Filterlisten übersetzt ein eigener Thread (`lists-worker.js`).
- `ablauf.log` im Datenordner vermerkt, wodurch ein Fenster geschlossen wurde.
- Nicht unabhängig geprüft.

## Updates veröffentlichen

Priel lädt `latest.json`, prüft die Ed25519-Signatur, lädt den Installer, prüft SHA-256 und installiert beim Beenden.

1. `npm run keygen` erzeugt einmalig `~/.priel/update-key.pem`. Sichere die Datei. Wer sie hat, kann Updates ausliefern; ohne sie gibt es keine mehr.
2. Die Adresse steht in `src/main/update-source.js` bei `feed`.
3. Version in `package.json` erhöhen, dann `npm run dist` und `npm run release`. Lade `Priel-Setup.exe`, `latest.json`, `latest.json.sig` und `phishing.bin` aus `dist/` hoch.

`.github/workflows/release.yml` erledigt das jede Woche mit der neuesten Electron-Version. Es braucht das Repository-Geheimnis `PRIEL_UPDATE_KEY` mit dem Inhalt der Schlüsseldatei.

## Rechtliches vor einer Veröffentlichung

- `npm run notices` erzeugt die Lizenzhinweise. Tor steht unter GPL-3.0: Biete den Quelltext der Version zusammen mit dem Download an.
- Für den eigenen Code von Priel ist noch keine Lizenz festgelegt. Bis dahin bleiben alle Rechte vorbehalten. Die Bestandteile Dritter behalten ihre eigenen Lizenzen.
- Der Installer ist nicht signiert. H.264 und AAC können in manchen Ländern Patentlizenzen erfordern.

# Eigene Engine

## Pipeline

```
Bytes → Tokenizer → DOM ─┐
                         ├→ Style → Box-Baum → Layout → Display List → Canvas
CSS   → Regeln ──────────┘      ↑
              QuickJS ändert DOM ┘
```

| Stufe | Datei |
|---|---|
| Tokenizer, Tree Builder | `src/engine/html/` |
| DOM | `src/engine/dom.js` |
| CSS-Regeln, Selektoren, Werte | `src/engine/css/` |
| Kaskade, Vererbung | `src/engine/style.js` |
| Boxen und Layout | `boxes.js`, `layout.js`, `inline.js`, `flex.js`, `grid.js`, `table.js` |
| Display List, Raster, Treffer-Test | `paint.js` |
| JavaScript (QuickJS/WASM) und Web-APIs | `js/runtime.js`, `js/bootstrap.js`, `js/bootstrap-more.js` |
| `<canvas>` (2D) | `canvas.js` |
| Rahmen (`<iframe>`) | `frames.js` |
| Laden, Ereignisse, Formulare, Navigation | `page.js` |
| Oberfläche und DevTools | `src/ui/` |
| Fenster, Netzwerk, Speicher | `src/main/` |

`Page` kennt weder Electron noch die Browser-DOM. Alles von außen (Netzwerk, Textmessung, Bilder) kommt über ein `host`-Objekt, deshalb laufen die Tests direkt in Node.

## JavaScript

Jede Seite und jeder Rahmen hat ein eigenes QuickJS mit eigenem Speicher. Skripte sehen nur `__h`, alle Web-APIs bauen die Bootstrap-Dateien darauf auf: Shadow DOM, eigene Elemente, Canvas 2D, iframes, `import()`, Beobachter, `fetch` mit Streams, Intl und mehr. QuickJS übersetzt nicht in Maschinencode und ist bei viel Rechenarbeit deutlich langsamer als Chromium. Läuft ein Aufruf zu lange (4 bis 8 Sekunden), wird er abgebrochen.

`npm run sites` lädt 30 echte Websites ohne Fenster und listet Skriptfehler auf, `npm run sites -- https://…` nur die genannten. `SITES="react.dev vuejs.org" SHOTS=bilder npm run test:engine` macht Bilder davon in der App.

## Was die eigene Engine noch nicht kann

Video und Ton, WebGL, Worker, WebSocket, IndexedDB, laufende CSS-Animationen (nur der Endzustand mit `forwards` wird gezeigt), Content-Security-Policy, Datei-Upload. Diese Schnittstellen melden sich als nicht verfügbar, damit Seiten ausweichen können. Seiten mit Bot-Prüfung (etwa Cloudflare) lassen die Engine meist nicht hinein. Klebende Elemente (`sticky`) funktionieren mit `top`, nicht mit `bottom` oder seitlich. Web-Fonts, die nur ein Skript einbindet, werden nicht geladen.

Fehlt einer Seite etwas davon sichtbar, bietet der Browser unten rechts den Wechsel zu Chromium an.

Styles werden nur für den geänderten Teil neu berechnet, außer nach DOM-Änderungen auf Seiten mit `:has()`. Box-Baum und Layout entstehen bei jeder Änderung für die ganze Seite neu.
