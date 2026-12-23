// Erzeugt einmalig den Schlüssel, der Updates signiert. Der private Teil liegt außerhalb des Projekts.
// Geht er verloren, kann keine installierte Fassung mehr automatisch aktualisiert werden: Sicherungskopie anlegen.
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
const file = path.join(homedir(), '.priel', 'update-key.pem'), src = path.resolve(import.meta.dirname, '../src/main/update-source.js');
if (!existsSync(file)) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 }); }
const key = createPublicKey(createPrivateKey(readFileSync(file))).export({ type: 'spki', format: 'der' }).toString('base64');
const feed = existsSync(src) ? /feed: '([^']*)'/.exec(readFileSync(src, 'utf8'))?.[1] || '' : '';
writeFileSync(src, `// Von scripts/keygen.mjs geschrieben. feed: Ordner mit latest.json, latest.json.sig und Priel-Setup.exe,\n// zum Beispiel https://github.com/NAME/priel/releases/latest/download\nexport default { feed: '${feed}', key: '${key}' };\n`);
console.log('Öffentlicher Schlüssel eingetragen. Privater Schlüssel:', file);
