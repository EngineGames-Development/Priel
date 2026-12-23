<div align="center">

<img src="build/icon.png" width="112" alt="Logo von Priel">

# Priel

**Ein Browser für Windows, der Werbung und Tracker von Anfang an blockiert.**

[![Neueste Version](https://img.shields.io/github/v/release/EngineGames-Development/priel?label=Version&color=4f22ff)](https://github.com/EngineGames-Development/priel/releases/latest)
[![Bau und Tests](https://github.com/EngineGames-Development/priel/actions/workflows/release.yml/badge.svg)](https://github.com/EngineGames-Development/priel/actions/workflows/release.yml)
![Windows 10 und 11](https://img.shields.io/badge/Windows-10%20und%2011-0b8a99)

### [Priel herunterladen](https://github.com/EngineGames-Development/priel/releases/latest)

[Funktionen](#funktionen) · [Installieren](#installieren) · [Sicherheit](SECURITY.md) · [Datenschutz](legal/DATENSCHUTZ.md) · [Entwicklung](docs/ENTWICKLUNG.md)

<img src="docs/bilder/start.jpg" width="100%" alt="Startseite von Priel mit Suchfeld und Schnellwahl">

</div>

## Funktionen

### Werbung und Tracker bleiben draußen

Priel blockiert Anfragen an Werbe- und Trackingdienste und blendet leere Werbeflächen aus. Ein Klick auf das Schild zeigt, was blockiert wurde. Macht eine Website Probleme, schaltest du den Schutz nur für sie ab.

<img src="docs/bilder/schutz.png" width="100%" alt="Ein Nachrichtenartikel, darüber die Liste der fünf blockierten Anfragen">

### Passwörter, die nur dort landen, wo sie hingehören

Der eingebaute Passwortmanager speichert verschlüsselt auf deinem Computer. Er fügt Passwörter nur ein, wenn du klickst und die Adresse genau stimmt. Dazu gibt es sichere Vorschläge, Import und Export, eine Prüfung auf Datenlecks und auf Wunsch ein Hauptpasswort.

<img src="docs/bilder/passwort.png" width="100%" alt="Anmeldeseite, unter dem Passwortfeld die Auswahl des gespeicherten Kontos">

<table>
<tr>
<td width="50%" valign="top"><img src="docs/bilder/warnung.png" alt="Warnung vor einer gefälschten Website"><br><b>Warnung vor Betrugsseiten</b><br>Bekannte Phishing- und Schadseiten lädt Priel erst gar nicht. Der Abgleich läuft auf deinem Gerät.</td>
<td width="50%" valign="top"><img src="docs/bilder/privat.jpg" alt="Privates Fenster in dunklem Violett"><br><b>Private Fenster</b><br>Verlauf und Cookies verschwinden, sobald du das Fenster schließt.</td>
</tr>
<tr>
<td width="50%" valign="top"><img src="docs/bilder/tor.jpg" alt="Tor-Fenster mit bestehender Verbindung"><br><b>Tor-Fenster</b><br>Leitet Websites über das Tor-Netzwerk. Ist Tor blockiert, wechselt Priel auf eine Brücke.</td>
<td width="50%" valign="top"><img src="docs/bilder/einstellungen.png" alt="Schutzeinstellungen mit Schaltern"><br><b>Klare Einstellungen</b><br>Jeder Schalter sagt in einem Satz, was er tut.</td>
</tr>
</table>

### Außerdem dabei

- **VPN:** WireGuard mit der Zugangsdatei deines Anbieters. Bricht die Verbindung ab, wird nichts ungeschützt gesendet.
- **Profile:** getrennte Konten, Cookies und Lesezeichen
- **Erweiterungen:** Chrome-Erweiterungen aus Dateien, nicht alle funktionieren
- **Schutz vor Wiedererkennung:** erschwert es Websites, dein Gerät wiederzuerkennen
- **Automatische Updates:** mit geprüfter Signatur
- **Eigene Engine:** ein selbst geschriebener HTML- und CSS-Renderer mit JavaScript, Canvas und Web Components, als Experiment zuschaltbar

*Die Websites auf den Bildern sind erfunden.*

## Installieren

1. Lade `Priel-Setup.exe` von der [Downloadseite](https://github.com/EngineGames-Development/priel/releases/latest).
2. Vergleiche auf Wunsch die Prüfsumme in PowerShell: `Get-FileHash .\Priel-Setup.exe`
3. Starte die Datei. Priel installiert sich nur für dein Windows-Konto.

> [!WARNING]
> Der Installer ist **nicht signiert**. Windows meldet deshalb einen unbekannten Herausgeber, und Virenscanner prüfen ihn möglicherweise mehrere Minuten. Priel ist ein privates Projekt und wurde **nicht unabhängig auf Sicherheit geprüft**. Du nutzt es auf eigenes Risiko.

> [!IMPORTANT]
> Hängt deine Sicherheit von Anonymität ab, nutze den [Tor Browser](https://www.torproject.org/). Er schützt besser als ein Tor-Fenster in Priel.

## Sicherheit und Rechtliches

- [Sicherheitslücke vertraulich melden](https://github.com/EngineGames-Development/priel/security/advisories/new) und [bekannte Grenzen](SECURITY.md)
- [Datenschutzhinweise](legal/DATENSCHUTZ.md)
- [Lizenzen der Bestandteile](legal/THIRD-PARTY-NOTICES.txt), darunter Chromium, Electron, Tor und wireproxy

Priel ist unabhängig und mit Google, dem Tor Project, WireGuard und den anderen genannten Projekten weder verbunden noch von ihnen unterstützt. Einige Websites untersagen Werbeblocker in ihren Nutzungsbedingungen. In manchen Ländern sind Tor oder VPN eingeschränkt.

Für den eigenen Code von Priel ist noch keine Lizenz festgelegt, bis dahin bleiben alle Rechte vorbehalten. Die Bestandteile Dritter behalten ihre eigenen Lizenzen.

## Mitentwickeln

Priel starten, bauen und testen sowie der Aufbau des Codes stehen in [docs/ENTWICKLUNG.md](docs/ENTWICKLUNG.md).
