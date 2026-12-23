// VPN: echte WireGuard-Verbindung zu einem zweiten wireproxy auf diesem Computer
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { runApp, check, wait, userData, answerDialog } from './app-helper.js';
import { freePort } from '../src/main/tunnel.js';

const pair = () => { const j = generateKeyPairSync('x25519').privateKey.export({ format: 'jwk' }), b = s => Buffer.from(s, 'base64url').toString('base64'); return { priv: b(j.d), pub: b(j.x) }; };
const server = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<title>Durch den Tunnel</title>x'); }).listen(0, '127.0.0.1');

runApp(55000, async d => {
  const s = pair(), c = pair(), port = await freePort();
  const srv = path.join(userData, 'server.conf'), cli = path.join(userData, 'client.conf');
  writeFileSync(srv, `[Interface]\nAddress = 10.9.0.1/32\nPrivateKey = ${s.priv}\nListenPort = ${port}\n\n[Peer]\nPublicKey = ${c.pub}\nAllowedIPs = 10.9.0.2/32\n\n[TCPServerTunnel]\nListenPort = 8080\nTarget = 127.0.0.1:${server.address().port}\n`);
  writeFileSync(cli, `[Interface]\nPrivateKey = ${c.priv}\nAddress = 10.9.0.2/32\nDNS = 10.9.0.1\nPostUp = calc.exe\n[Peer]\nPublicKey = ${s.pub}\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:${port}\n`);
  const start = () => spawn(path.resolve('vendor/wireproxy.exe'), ['-c', srv], { stdio: 'ignore' });
  let peer = start();
  try {
    answerDialog(cli);
    check('WireGuard-Datei angenommen', !(await d.js('return native.vpnImport()')).error);
    const raw = readFileSync(path.join(userData, 'vpn/config.bin'), 'latin1');
    check('Schlüssel liegt nur verschlüsselt auf der Platte', !raw.includes(c.priv));
    await d.js('return native.vpnOn()');
    check('VPN verbindet', await d.until(`document.querySelector('#b-vpn').className==='on'`, 15000), await d.js('return native.vpn()'));
    await wait(1700);
    check('Klartext-Konfiguration wieder gelöscht', !readdirSync(path.join(userData, 'vpn')).includes('run.conf'));
    await d.go('http://10.9.0.1:8080/'); check('Seite kommt durch den Tunnel', await d.loaded('Durch den Tunnel'), await d.title());
    await d.shot('v-vpn');
    peer.kill(); await wait(300);
    const app = await d.js('return native.vpn()'); check('Vorher verbunden', app.on);
    // Tunnelprogramm hart beenden: es darf nichts am VPN vorbeigehen
    const { execFileSync } = await import('node:child_process');
    const kids = execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='wireproxy.exe' and ParentProcessId=${process.pid}" | ForEach-Object ProcessId`]).toString().trim().split(/\s+/).filter(Boolean);
    for (const k of kids) try { process.kill(+k); } catch { /* schon beendet */ }
    check('Abbruch wird gemeldet', await d.until(`document.querySelector('#b-vpn').className==='error'`));
    await d.go('https://example.com/'); check('Notbremse: ohne Tunnel kein Datenverkehr', await d.until(`!document.querySelector('#fail').hidden && document.querySelector('#fail h1').textContent.includes('VPN')`, 12000), await d.text('#fail'));
    await d.shot('v-notbremse');
    await d.js('return native.vpnOff()');
    check('VPN aus: Leiste blendet Anzeige aus', await d.until(`document.querySelector('#b-vpn').hidden`));
    writeFileSync(cli, '[Interface]\nAddress = 1.2.3.4/32'); check('Unbrauchbare Datei wird abgelehnt', !!(await d.js('return native.vpnImport()')).error);
  } finally { peer.kill(); }
});
