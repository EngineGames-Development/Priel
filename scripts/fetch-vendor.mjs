// Holt die mitgelieferten Fremdkomponenten von den offiziellen Quellen und prüft ihre Prüfsummen.
// Aufruf: npm run vendor. Neue Versionen: Nummer und SHA-256 hier eintragen, nachdem die Signatur geprüft ist.
import { createHash } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, copyFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const out = path.resolve(import.meta.dirname, '../vendor');
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/tar.exe') : 'tar';
const BIN = [
  // Signatur geprüft gegen den Schlüssel der Tor-Browser-Entwickler EF6E286DDA85EA2A4BA7DE684E2C6E8793298290
  { name: 'tor', url: 'https://dist.torproject.org/torbrowser/16.0.4/tor-expert-bundle-windows-x86_64-16.0.4.tar.gz', sha: 'a604c095282582fb7a466a47c945715f0ea148cbe8bbfe71a070970c702dbbd9',
    files: { 'tor/tor.exe': 'tor/tor.exe', 'docs/tor.txt': 'tor/LICENSE-tor.txt', 'docs/openssl.txt': 'tor/LICENSE-openssl.txt', 'docs/libevent.txt': 'tor/LICENSE-libevent.txt', 'docs/zlib.txt': 'tor/LICENSE-zlib.txt', 'docs/lyrebird.txt': 'tor/LICENSE-lyrebird.txt', 'tor/pluggable_transports/lyrebird.exe': 'tor/lyrebird.exe', 'tor/pluggable_transports/pt_config.json': 'tor/pt_config.json' } },
  { name: 'wireproxy', url: 'https://github.com/windtf/wireproxy/releases/download/v1.1.3/wireproxy_windows_amd64.tar.gz', sha: 'bce041ea9fe0f8a3351301dcbe29cdf6a523bb25cf9c62f17ebb5699a8051d0f', files: { 'wireproxy.exe': 'wireproxy.exe' } },
];
const TEXT = {
  'filters/easylist.txt': 'https://easylist.to/easylist/easylist.txt',
  'filters/easyprivacy.txt': 'https://easylist.to/easylist/easyprivacy.txt',
  'filters/easylistgermany.txt': 'https://easylist.to/easylistgermany/easylistgermany.txt',
  'filters/urlhaus.txt': 'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt',
  'LICENSE-phishing.txt': 'https://raw.githubusercontent.com/Phishing-Database/Phishing.Database/master/LICENSE',
  'LICENSE-wireproxy.txt': 'https://raw.githubusercontent.com/windtf/wireproxy/v1.1.3/LICENSE',
};
const curl = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/curl.exe') : 'curl';
const run = promisify(execFile);
const get = async u => (await run(curl, ['-fsSL', '--max-time', '80', '--retry', '2', u], { encoding: 'buffer', maxBuffer: 1 << 28 })).stdout;

/** Der Anbieter sperrt häufige Abrufe. Dann gilt die Liste der letzten Priel-Version weiter, statt ein Sicherheitsupdate zu verhindern. */
async function phishing() {
  const txt = path.join(out, 'filters/phishing.txt'), bin = path.join(out, 'filters/phishing.bin');
  try {
    const t = await get('https://phish.co.za/latest/phishing-domains-ACTIVE.txt');
    if (t.length < 1e6 || /<html/i.test(t.subarray(0, 500).toString())) throw new Error('unbrauchbar');
    writeFileSync(txt, t); console.log('ok filters/phishing.txt');
  } catch {
    const b = await get('https://github.com/EngineGames-Development/priel/releases/latest/download/phishing.bin');
    if (b.length < 1e6 || b.length % 8) throw new Error('Phishing-Liste unbrauchbar');
    rmSync(txt, { force: true }); writeFileSync(bin, b); console.log('ok phishing.bin aus der letzten Version (Anbieter nicht erreichbar)');
  }
}

mkdirSync(path.join(out, 'filters'), { recursive: true });
mkdirSync(path.join(out, 'tor'), { recursive: true });
await Promise.all([
  phishing(),
  ...BIN.map(async b => {
    const data = await get(b.url), sha = createHash('sha256').update(data).digest('hex');
    if (sha !== b.sha) throw new Error(`${b.name}: Prüfsumme stimmt nicht (${sha})`);
    const dir = mkdtempSync(path.join(tmpdir(), 'priel-vendor-'));
    writeFileSync(path.join(dir, 'a.tar.gz'), data);
    execFileSync(tar, ['-xzf', 'a.tar.gz'], { cwd: dir });
    for (const [from, to] of Object.entries(b.files)) copyFileSync(path.join(dir, from), path.join(out, to));
    rmSync(dir, { recursive: true });
    console.log('ok', b.name);
  }),
  ...Object.entries(TEXT).map(async ([to, u]) => { writeFileSync(path.join(out, to), await get(u)); console.log('ok', to); }),
]);
copyFileSync(path.join(import.meta.dirname, 'gpl-3.0.txt'), path.join(out, 'tor/LICENSE-GPL-3.0.txt'));
writeFileSync(path.join(out, 'tor/bridges.json'), JSON.stringify(JSON.parse(readFileSync(path.join(out, 'tor/pt_config.json'), 'utf8')).bridges));
rmSync(path.join(out, 'tor/pt_config.json'));
await import('./filters.mjs');
