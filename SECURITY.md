# Sicherheit

## Eine Lücke melden

Melde Sicherheitslücken bitte vertraulich über [Report a vulnerability](https://github.com/EngineGames-Development/priel/security/advisories/new) und nicht als öffentliches Issue. Hilfreich sind Version, Schritte zum Nachstellen und mögliche Folgen. Lücken in Chromium, Electron, Tor oder wireproxy melde bitte direkt dem jeweiligen Projekt.

*Please report vulnerabilities privately via the link above, not in a public issue.*

## Unterstützte Versionen

Nur die neueste Version erhält Korrekturen. Einen festen Zeitplan oder eine garantierte Reaktionszeit gibt es nicht.

## Bekannte Grenzen

- Priel wurde nicht unabhängig geprüft. Verlasse dich nicht darauf, wenn deine Sicherheit davon abhängt.
- Der Installer hat keine Windows-Codesignatur. Windows und Virenscanner können deshalb warnen. Vergleiche die SHA-256-Prüfsumme mit der auf der Release-Seite.
- Priel hängt von Electron ab und erhält Chromium-Korrekturen erst mit einer neuen Priel-Version, also später als Chrome.
- Tor-Fenster schützen schlechter vor Wiedererkennung als der Tor Browser. Nutze bei echtem Risiko den [Tor Browser](https://www.torproject.org/).
- Die Listen für Schad- und Betrugsseiten sind nie vollständig.
- Ohne Hauptpasswort kann jeder, der dein Windows-Konto benutzt, gespeicherte Passwörter sehen. Schadsoftware auf deinem Computer kann ein Browser nicht abwehren.
- Der Schutz vor Wiedererkennung erfasst keine Web Worker.

## Updates

Updates sind mit Ed25519 signiert. Priel prüft Signatur und SHA-256, bevor es einen Installer startet. Der private Schlüssel gehört nicht ins Repository.
