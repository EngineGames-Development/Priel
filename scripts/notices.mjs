// Erzeugt legal/THIRD-PARTY-NOTICES.txt aus den tatsächlich ausgelieferten Bestandteilen. Aufruf: npm run notices
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), read = f => readFileSync(path.join(root, f), 'utf8').trim();
const lock = JSON.parse(read('package-lock.json')), line = '='.repeat(78);
const out = [`Priel: Lizenzen der mitgelieferten Bestandteile

Priel enthält oder verteilt die unten genannten Bestandteile. Ihre Lizenzen gelten jeweils nur für den
genannten Bestandteil. Chromium und Electron: Die vollständigen Texte liegen im Programmordner in den Dateien
LICENSE.electron.txt und LICENSES.chromium.html.

Tor ist eine Marke von The Tor Project, Inc. WireGuard ist eine eingetragene Marke von Jason A. Donenfeld.
Priel ist mit keinem der genannten Projekte verbunden und wird von keinem unterstützt.`];
const add = (name, info, text) => out.push(`${line}\n${name}\n${info}\n${line}\n\n${text}`);
const T = read('scripts/fetch-vendor.mjs'), v = r => r.exec(T)[1];
add('Tor (eigenständiges Programm vendor/tor/tor.exe, unverändert)', `Aus dem Tor Expert Bundle ${v(/tor-expert-bundle-windows-x86_64-([\d.]+)\.tar/)}. Diese Fassung steht unter der GNU General Public License, Version 3.
Quelltext: https://gitlab.torproject.org/tpo/core/tor (Version 0.4.9.18) und https://dist.torproject.org/
Bauanleitung: https://gitlab.torproject.org/tpo/applications/tor-browser-build`, ['tor', 'openssl', 'libevent', 'zlib'].map(n => read(`vendor/tor/LICENSE-${n}.txt`)).join('\n\n' + '-'.repeat(78) + '\n\n') + '\n\n' + '-'.repeat(78) + '\n\n' + read('vendor/tor/LICENSE-GPL-3.0.txt'));
add('Lyrebird (eigenständiges Programm vendor/tor/lyrebird.exe, unverändert)', 'Aus demselben Tor Expert Bundle. Überträgt Tor-Verbindungen über Brücken (obfs4).\nQuelltext: https://gitlab.torproject.org/tpo/anti-censorship/pluggable-transports/lyrebird', read('vendor/tor/LICENSE-lyrebird.txt'));
add('Phishing.Database (Datendatei, in Streuwerte umgerechnet)', 'https://github.com/Phishing-Database/Phishing.Database, MIT-Lizenz.', read('vendor/LICENSE-phishing.txt'));
add('wireproxy (eigenständiges Programm vendor/wireproxy.exe, unverändert)', `Version ${v(/download\/v([\d.]+)\/wireproxy/)}, https://github.com/windtf/wireproxy, ISC-Lizenz. Enthält wireguard-go (MIT, Copyright (C) 2017-2025 WireGuard LLC),\ngVisor (Apache 2.0, https://github.com/google/gvisor) sowie die Go-Laufzeit und golang.org/x/net, crypto, sys, time (BSD-3-Clause, Copyright 2009 The Go Authors),\nheredoc (MIT, Copyright (c) 2014-2019 TSUYUSATO Kitsune), argparse (MIT, Copyright (c) 2017 Alexey Kamenskiy), go-socks5 (MIT, thinkgo),\ngo-ini/ini (Apache 2.0, Copyright 2014 Unknwon) und google/btree (Apache 2.0, Copyright 2014 Google Inc.).`, read('vendor/LICENSE-wireproxy.txt') + '\n\n' + read('scripts/licenses-go.txt'));
add('EasyList, EasyPrivacy, EasyList Germany (Datendateien, unverändert)', 'Urheber: The EasyList authors (https://easylist.to/). Lizenz: Creative Commons Attribution-ShareAlike 3.0 Unported oder GPL-3.0, jeweils auch spätere Versionen.', 'https://creativecommons.org/licenses/by-sa/3.0/legalcode');
add('Online Malicious Domains Blocklist (Datendatei, unverändert)', 'https://gitlab.com/malware-filter/urlhaus-filter auf Grundlage von URLhaus (abuse.ch). Lizenz: CC0 1.0 und MIT.', 'https://creativecommons.org/publicdomain/zero/1.0/legalcode');
for (const [k, p] of Object.entries(lock.packages)) {
  if (!k || p.dev || !existsSync(path.join(root, k))) continue;
  const pkg = JSON.parse(read(k + '/package.json')), repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url || pkg.homepage || '';
  const f = readdirSync(path.join(root, k)).find(n => /^(licen[sc]e|copying)/i.test(n));
  const up = !f && pkg.name.startsWith('@ghostery/') ? 'node_modules/@ghostery/adblocker/LICENSE' : null;
  const mit = `MIT License\n\nCopyright (c) ${typeof pkg.author === 'string' ? pkg.author : pkg.author?.name || pkg.name + ' contributors'}\n\n${read('scripts/licenses-go.txt').split('[MIT]')[1].split('[')[0].trim()}`;
  const text = f ? read(`${k}/${f}`) : up && existsSync(path.join(root, up)) ? read(up) : pkg.license === 'MIT' ? mit : null;
  if (!text) throw new Error(`Lizenztext fehlt: ${pkg.name} (${pkg.license})`);
  add(`${pkg.name} ${pkg.version}`, `Lizenz: ${pkg.license}. ${repo}${pkg.license === 'MPL-2.0' ? '\nDer unveränderte Quelltext ist unter der genannten Adresse erhältlich.' : ''}`, text);
}
writeFileSync(path.join(root, 'legal/THIRD-PARTY-NOTICES.txt'), out.join('\n\n\n') + '\n');
console.log(out.length - 1, 'Bestandteile');
