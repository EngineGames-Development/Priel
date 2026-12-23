// Beschreibt und signiert dist/Priel-Setup.exe. Danach die drei Dateien in dist/ an der Updatequelle veröffentlichen.
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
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
console.log('signiert:', version);
