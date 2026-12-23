# Datenschutzhinweise für Priel

Priel hat kein Benutzerkonto, keine Nutzungsstatistik und keinen eigenen Server. Der Browser sendet keine Daten an seine Entwickler.

## Was auf deinem Computer gespeichert wird

- Lesezeichen, Verlauf, Einstellungen, Downloadliste, Cookies und Websitedaten, getrennt nach Profil. Sie liegen im Ordner %APPDATA%\Priel und sind außer den Cookies nicht verschlüsselt.
- Passwörter, die du speicherst. Sie sind mit der Windows-Datenschutzfunktion verschlüsselt, mit Hauptpasswort zusätzlich mit AES-256. Ohne Hauptpasswort kann sie jeder sehen, der dein Windows-Konto benutzt.
- Ein kurzes Ablaufprotokoll (ablauf.log): Programmstarts, geschlossene Fenster und Abstürze, ohne besuchte Adressen.
- Dein WireGuard-Zugang, falls du ein VPN einrichtest. Er wird mit der Windows-Datenschutzfunktion verschlüsselt. Während des Verbindungsaufbaus liegt er kurz unverschlüsselt in einer Datei.
- Private Fenster und Tor-Fenster speichern weder Verlauf noch Cookies dauerhaft. Heruntergeladene Dateien bleiben erhalten.

Unter „Einstellungen, Daten löschen“ entfernst du diese Daten.

## Welche Verbindungen Priel selbst aufbaut

- Filterlisten: easylist.to, malware-filter.gitlab.io und phish.co.za, alle paar Stunden bis Tage. Diese Server sehen dabei deine IP-Adresse, aber nicht, welche Seiten du besuchst.
- Rechtschreibung: Chromium lädt beim ersten Mal Wörterbücher von einem Google-Server.
- Websitesymbole: Sie kommen von der Website, die du öffnest.
- Verschlüsseltes DNS: der Dienst, den du auswählst. Er sieht die aufgerufenen Hostnamen.
- Updates: github.com, alle paar Stunden. GitHub sieht deine IP-Adresse. Unter „Über und Rechtliches“ schaltest du die automatische Suche ab.
- Passwörter prüfen, nur auf deinen Klick: api.pwnedpasswords.com erhält die ersten 5 Zeichen einer Prüfsumme, nie das Passwort.
- Tor und VPN: Server des Tor-Netzwerks oder deines VPN-Anbieters, sobald du sie einschaltest.

Die Prüfung auf Schad- und Betrugsseiten findet nur auf deinem Computer statt.

## Websites, Suchmaschinen und Erweiterungen

Besuchte Websites und deine Suchmaschine verarbeiten Daten nach ihren eigenen Regeln. Erweiterungen können je nach Berechtigung Seiteninhalte lesen. Füge nur Erweiterungen hinzu, denen du vertraust.
